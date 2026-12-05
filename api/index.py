from __future__ import annotations

from fastapi import FastAPI, Query, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from api.klerp_client import (
    COOKIE_CREDS,
    COOKIE_SESSION,
    KLERPClient,
    _is_secure_cookie,
    decrypt_payload,
    encrypt_payload,
    fetch_attendance_only,
    fetch_klerp_captcha,
    perform_klerp_login,
)

app = FastAPI(title="KL University Attendance & TCBR Simulator")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class LoginRequest(BaseModel):
    username: str
    password: str
    captcha: str
    captcha_token: str


@app.get("/api/auth/captcha")
async def api_auth_captcha():
    return await fetch_klerp_captcha()


@app.post("/api/auth/login")
async def api_auth_login(request: Request, response: Response, body: LoginRequest):
    result = await perform_klerp_login(
        body.username,
        body.password,
        body.captcha,
        body.captcha_token,
    )
    secure = _is_secure_cookie(request)

    session_token = encrypt_payload(
        {
            "username": result["username"],
            "student_name": result["student_name"],
            "cookies": result["cookies"],
        }
    )

    response.set_cookie(
        COOKIE_SESSION,
        session_token,
        httponly=True,
        secure=secure,
        samesite="lax",
        max_age=86400 * 7,
    )
    response.delete_cookie(COOKIE_CREDS)
    return {
        "ok": True,
        "student_name": result["student_name"],
        "university_id": result["username"],
    }


@app.post("/api/auth/logout")
async def api_auth_logout(response: Response):
    response.delete_cookie(COOKIE_SESSION)
    response.delete_cookie(COOKIE_CREDS)
    return {"ok": True}


@app.get("/api/auth/session")
async def api_auth_session(request: Request):
    data = decrypt_payload(request.cookies.get(COOKIE_SESSION))
    if not data or not data.get("cookies"):
        return {"authenticated": False, "student_name": "", "university_id": ""}
    return {
        "authenticated": True,
        "student_name": data.get("student_name", ""),
        "university_id": data.get("username", ""),
    }


@app.get("/api/attendance")
async def api_attendance(
    request: Request,
    response: Response,
    year_id: str = Query(default=""),
    sem_id: str = Query(default=""),
):
    client = KLERPClient(request, response)
    return await fetch_attendance_only(client, year_id=year_id, sem_id=sem_id)
