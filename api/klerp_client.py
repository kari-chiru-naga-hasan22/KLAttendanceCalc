from __future__ import annotations

import asyncio
import base64
import hashlib
import json
import os
import re
from typing import Any, Optional
from urllib.parse import urljoin, urlparse

import httpx
from bs4 import BeautifulSoup
from cryptography.fernet import Fernet, InvalidToken
from fastapi import HTTPException, Request, Response

KLERP_BASE_URL = os.getenv("KLERP_BASE_URL", "https://newerp.kluniversity.in").rstrip("/")
LOGIN_URL = f"{KLERP_BASE_URL}/index.php?r=site%2Flogin"
CAPTCHA_FALLBACK_URL = f"{KLERP_BASE_URL}/index.php?r=site%2Fcaptcha"
ATTENDANCE_FORM_URL = "index.php?r=studentattendance%2Fstudentdailyattendance%2Fsearchgetinput"
ATTENDANCE_POST_URL = "index.php?r=studentattendance%2Fstudentdailyattendance%2Fcourselist"
PROFILE_URL = "index.php?r=studentinfo%2Fstudentprofileinfo%2Fviewprofileindi"

COOKIE_SESSION = "kl_att_session"
COOKIE_CREDS = "kl_att_creds"

def _build_fernet() -> Fernet:
    if _ENV_KEY:
        return Fernet(_ENV_KEY.encode("utf-8"))
    seed = os.getenv("VERCEL_PROJECT_ID", "kl-attendance-calc-dev-key")
    digest = hashlib.sha256(seed.encode("utf-8")).digest()
    return Fernet(base64.urlsafe_b64encode(digest))


_ENV_KEY = os.getenv("KL_ATT_SECRET_KEY", os.getenv("EASYKLERP_SECRET_KEY", "")).strip()
_FERNET = _build_fernet()

DEFAULT_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/130.0.0.0 Safari/537.36"
    ),
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-IN,en;q=0.9",
}

_POOL_CLIENT: Optional[httpx.AsyncClient] = None


def get_shared_http_client() -> httpx.AsyncClient:
    global _POOL_CLIENT
    if _POOL_CLIENT is None or _POOL_CLIENT.is_closed:
        _POOL_CLIENT = httpx.AsyncClient(
            headers=DEFAULT_HEADERS,
            follow_redirects=True,
            timeout=httpx.Timeout(20.0, connect=10.0),
            limits=httpx.Limits(max_connections=32, max_keepalive_connections=16),
        )
    return _POOL_CLIENT


def _is_secure_cookie(request: Optional[Request] = None) -> bool:
    if os.getenv("VERCEL") or os.getenv("KL_ATT_SECURE_COOKIES") == "1":
        return True
    if request is not None:
        proto = request.headers.get("x-forwarded-proto", request.url.scheme)
        return proto == "https"
    return False


def encrypt_payload(payload: dict[str, Any]) -> str:
    raw = json.dumps(payload, separators=(",", ":")).encode("utf-8")
    return _FERNET.encrypt(raw).decode("utf-8")


def decrypt_payload(token: Optional[str]) -> Optional[dict[str, Any]]:
    if not token:
        return None
    try:
        raw = _FERNET.decrypt(token.encode("utf-8"))
        return json.loads(raw.decode("utf-8"))
    except (InvalidToken, ValueError, TypeError):
        return None


def clean_text(val: Any) -> str:
    if val is None:
        return ""
    return re.sub(r"\s+", " ", str(val)).strip()


def safe_int(val: Any, default: int = 0) -> int:
    try:
        return int(float(clean_text(val)))
    except (TypeError, ValueError):
        return default


def extract_csrf(html: str) -> str:
    soup = BeautifulSoup(html, "html.parser")
    meta = soup.find("meta", attrs={"name": "csrf-token"})
    if meta and meta.get("content"):
        return str(meta["content"])
    inp = soup.find("input", attrs={"name": "_csrf"})
    if inp and inp.get("value"):
        return str(inp["value"])
    return ""


def _build_cookie_jar(cookies_dict: dict[str, str]) -> httpx.Cookies:
    """Build an httpx.Cookies jar scoped to KLERP's host so Set-Cookie rotates cleanly."""
    jar = httpx.Cookies()
    host = urlparse(KLERP_BASE_URL).hostname or "newerp.kluniversity.in"
    for k, v in cookies_dict.items():
        jar.set(str(k), str(v), domain=host, path="/")
    return jar


def _extract_cookies_dict(cookies: httpx.Cookies) -> dict[str, str]:
    """Extract cookies from httpx.Cookies.jar without triggering CookieConflict."""
    return {c.name: c.value for c in cookies.jar if c.value is not None}


def is_login_page(html: str, final_url: str = "") -> bool:
    if "site%2Flogin" in final_url or "site/login" in final_url:
        return True
    lower = html.lower()
    return (
        ("loginform[username]" in lower and "loginform[password]" in lower)
        or ("loginform-username" in lower and "loginform-password" in lower)
        or ("loginformusernameid" in lower and "loginformpasswordid" in lower)
    )


async def fetch_klerp_captcha() -> dict[str, str]:
    """
    Fetch KLERP login page and CAPTCHA image, returning a base64 data URL
    and an encrypted pre-login token containing CSRF + session cookies.
    """
    async with httpx.AsyncClient(
        headers=DEFAULT_HEADERS,
        follow_redirects=True,
        timeout=httpx.Timeout(20.0, connect=10.0),
    ) as client:
        r_login = await client.get(LOGIN_URL)
        soup = BeautifulSoup(r_login.text, "html.parser")
        csrf = extract_csrf(r_login.text)
        cap_img = soup.find("img", id="loginform-captcha-image") or soup.find(
            "img", src=re.compile(r"captcha", re.I)
        )
        cap_src = (
            urljoin(f"{KLERP_BASE_URL}/", str(cap_img["src"]))
            if cap_img and cap_img.get("src")
            else CAPTCHA_FALLBACK_URL
        )
        r_cap = await client.get(cap_src)
        content_type = r_cap.headers.get("content-type", "image/png").split(";")[0].strip() or "image/png"
        b64 = base64.b64encode(r_cap.content).decode("ascii")
        cookies = _extract_cookies_dict(client.cookies)
        captcha_token = encrypt_payload({"csrf": csrf, "cookies": cookies})
        return {
            "image_data_url": f"data:{content_type};base64,{b64}",
            "captcha_token": captcha_token,
        }


async def perform_klerp_login(
    username: str,
    password: str,
    captcha: str,
    captcha_token: str,
) -> dict[str, Any]:
    """
    Log into newerp.kluniversity.in using the user-supplied CAPTCHA and
    the encrypted pre-login CSRF/cookie token.
    """
    pre_login = decrypt_payload(captcha_token)
    if not pre_login or not pre_login.get("cookies"):
        raise HTTPException(status_code=400, detail="CAPTCHA expired. Please refresh and try again.")
    captcha_text = captcha.strip()
    if not captcha_text:
        raise HTTPException(status_code=400, detail="Please enter the CAPTCHA text.")

    csrf = str(pre_login.get("csrf", ""))
    pre_cookies = {str(k): str(v) for k, v in dict(pre_login.get("cookies", {})).items()}

    async with httpx.AsyncClient(
        headers=DEFAULT_HEADERS,
        cookies=_build_cookie_jar(pre_cookies),
        follow_redirects=True,
        timeout=httpx.Timeout(20.0, connect=10.0),
    ) as client:
        payload = {
            "_csrf": csrf,
            "LoginForm[username]": username.strip(),
            "LoginForm[password]": password,
            "LoginForm[captcha]": captcha_text,
            "LoginForm[rememberMe]": "0",
        }
        r_post = await client.post(
            LOGIN_URL,
            data=payload,
            headers={"Referer": LOGIN_URL},
        )
        if not is_login_page(r_post.text, str(r_post.url)):
            cookies = _extract_cookies_dict(client.cookies)
            # Extract student name from landing page or profile summary
            name = ""
            psoup = BeautifulSoup(r_post.text, "html.parser")
            hdiv = psoup.find("div", class_=lambda c: c and "fs-5" in c and "fw-medium" in c)
            if hdiv:
                lines = [clean_text(l) for l in hdiv.get_text("\n").split("\n") if clean_text(l)]
                if lines:
                    name = lines[0]
            if not name:
                span = psoup.find("span", class_=re.compile(r"user|profile", re.I))
                if span:
                    name = clean_text(span.get_text())
            return {
                "cookies": cookies,
                "username": username.strip(),
                "student_name": name or username.strip(),
            }

        err_soup = BeautifulSoup(r_post.text, "html.parser")
        err_texts = [
            clean_text(el.get_text(" ", strip=True))
            for el in err_soup.select(".help-block, .invalid-feedback, .alert-danger, .alert")
        ]
        err_texts = [t for t in err_texts if t]
        err_joined = " ".join(err_texts).lower()

        if "incorrect username or password" in err_joined:
            raise HTTPException(status_code=401, detail="Invalid University ID or Password.")
        if "verification code" in err_joined or "captcha" in err_joined:
            raise HTTPException(status_code=401, detail="Invalid CAPTCHA. Please try again.")
        if err_texts:
            raise HTTPException(status_code=401, detail=err_texts[0])

    raise HTTPException(status_code=401, detail="Unable to sign into KLERP.")


class KLERPClient:
    """Stateless per-request KLERP client backed by encrypted HttpOnly cookies."""

    def __init__(self, request: Request, response: Response):
        self.request = request
        self.response = response
        self.session_data = decrypt_payload(request.cookies.get(COOKIE_SESSION))
        self.creds_data = decrypt_payload(request.cookies.get(COOKIE_CREDS))
        if not self.session_data or not self.session_data.get("cookies"):
            raise HTTPException(status_code=401, detail="Not authenticated")
        self.username: str = str(self.session_data.get("username", ""))
        self.student_name: str = str(self.session_data.get("student_name", self.username))
        self.cookies: dict[str, str] = dict(self.session_data.get("cookies", {}))
        self.relogged = False

    def _persist_cookies(self) -> None:
        secure = _is_secure_cookie(self.request)
        token = encrypt_payload(
            {
                "username": self.username,
                "student_name": self.student_name,
                "cookies": self.cookies,
            }
        )
        self.response.set_cookie(
            COOKIE_SESSION,
            token,
            httponly=True,
            secure=secure,
            samesite="lax",
            max_age=86400 * 7,
        )

    async def _relogin(self) -> None:
        raise HTTPException(status_code=401, detail="Session expired. Please sign in again.")

    async def get(self, path_or_url: str) -> httpx.Response:
        url = urljoin(f"{KLERP_BASE_URL}/", path_or_url)
        async with httpx.AsyncClient(
            headers=DEFAULT_HEADERS,
            cookies=_build_cookie_jar(self.cookies),
            follow_redirects=True,
            timeout=httpx.Timeout(20.0, connect=10.0),
        ) as client:
            res = await client.get(url)
        if is_login_page(res.text, str(res.url)):
            await self._relogin()
        return res

    async def post(
        self,
        path_or_url: str,
        data: dict[str, Any],
        headers: Optional[dict[str, str]] = None,
    ) -> httpx.Response:
        url = urljoin(f"{KLERP_BASE_URL}/", path_or_url)
        async with httpx.AsyncClient(
            headers=DEFAULT_HEADERS,
            cookies=_build_cookie_jar(self.cookies),
            follow_redirects=True,
            timeout=httpx.Timeout(20.0, connect=10.0),
        ) as client:
            res = await client.post(url, data=data, headers=headers)
        if is_login_page(res.text, str(res.url)):
            await self._relogin()
        return res


def _extract_select_options(html: str, id_hints: list[str]) -> tuple[list[dict[str, str]], str]:
    soup = BeautifulSoup(html, "html.parser")
    for sel in soup.find_all("select"):
        sid = (sel.get("id") or sel.get("name") or "").lower()
        if any(h in sid for h in id_hints):
            opts: list[dict[str, str]] = []
            selected_id = ""
            for opt in sel.find_all("option"):
                val = (opt.get("value") or "").strip()
                label = clean_text(opt.get_text())
                if val:
                    opts.append({"id": val, "label": label})
                    if opt.has_attr("selected"):
                        selected_id = val
            if opts and not selected_id:
                selected_id = opts[0]["id"]
            return opts, selected_id
    return [], ""


def parse_attendance_register_html(html: str) -> list[dict[str, Any]]:
    """
    Parse KLERP Attendance Register table, grouping components by course_code
    and preserving exact KLERP fr_date ('Y' or 'N') per component.
    """
    soup = BeautifulSoup(html, "html.parser")
    rows_raw: list[dict[str, Any]] = []

    for table in soup.find_all("table"):
        headers = [clean_text(th.get_text()).lower() for th in table.find_all("th")]
        if not headers:
            continue
        joined = " ".join(headers)
        if "course" not in joined or "attended" not in joined:
            continue

        tbody = table.find("tbody") or table
        for tr in tbody.find_all("tr"):
            tds = tr.find_all("td")
            if len(tds) < 11:
                continue
            code = clean_text(tds[1].get_text()).upper()
            name = clean_text(tds[2].get_text())
            ltps = clean_text(tds[3].get_text()).upper()[:1] or "L"
            section = clean_text(tds[4].get_text())
            fr_raw = clean_text(tds[7].get_text()).upper()
            fr_date = "Y" if fr_raw == "Y" else "N"
            conducted = safe_int(tds[8].get_text())
            attended = safe_int(tds[9].get_text())
            absent = safe_int(tds[10].get_text())
            tcbr = safe_int(tds[11].get_text()) if len(tds) > 11 else 0
            portal_pct = safe_int(tds[12].get_text()) if len(tds) > 12 else 0

            if not code or code.lower() in ("course code", "coursecode"):
                continue

            rows_raw.append(
                {
                    "course_code": code,
                    "course_name": name or code,
                    "ltps": ltps,
                    "section": section,
                    "attended": attended,
                    "conducted": conducted,
                    "absent": absent,
                    "tcbr": tcbr,
                    "fr_date": fr_date,
                    "portal_pct": portal_pct,
                }
            )
        if rows_raw:
            break

    grouped: dict[str, dict[str, Any]] = {}
    for row in rows_raw:
        code = row["course_code"]
        if code not in grouped:
            grouped[code] = {
                "course_code": code,
                "course_name": row["course_name"],
                "components": [],
            }
        grouped[code]["components"].append(
            {
                "ltps": row["ltps"],
                "section": row["section"],
                "attended": row["attended"],
                "conducted": row["conducted"],
                "absent": row["absent"],
                "tcbr": row["tcbr"],
                "fr_date": row["fr_date"],
                "portal_pct": row["portal_pct"],
            }
        )

    return list(grouped.values())


async def fetch_attendance_only(
    client: KLERPClient,
    year_id: str = "",
    sem_id: str = "",
) -> dict[str, Any]:
    form_res = await client.get(ATTENDANCE_FORM_URL)
    form_html = form_res.text
    csrf = extract_csrf(form_html)

    year_options, default_year = _extract_select_options(form_html, ["academicyear", "year"])
    sem_options, default_sem = _extract_select_options(form_html, ["semesterid", "semester"])

    target_year = str(year_id).strip() or default_year or (year_options[0]["id"] if year_options else "29")
    target_sem = str(sem_id).strip() or default_sem or (sem_options[0]["id"] if sem_options else "1")

    async def _post_term(y_id: str, s_id: str) -> list[dict[str, Any]]:
        post_res = await client.post(
            ATTENDANCE_POST_URL,
            data={
                "_csrf": csrf,
                "DynamicModel[academicyear]": y_id,
                "DynamicModel[semesterid]": s_id,
            },
            headers={
                "X-CSRF-Token": csrf,
                "X-Requested-With": "XMLHttpRequest",
                "Referer": f"{KLERP_BASE_URL}/{ATTENDANCE_FORM_URL}",
            },
        )
        return parse_attendance_register_html(post_res.text)

    subjects = await _post_term(target_year, target_sem)

    # Auto-select latest populated term if year_id/sem_id omitted and selected term has 0 subjects
    if not year_id and not sem_id and not subjects and year_options and sem_options:
        for y_opt in year_options[:2]:
            for s_opt in sem_options:
                if y_opt["id"] == target_year and s_opt["id"] == target_sem:
                    continue
                candidate = await _post_term(y_opt["id"], s_opt["id"])
                if candidate:
                    subjects = candidate
                    target_year = y_opt["id"]
                    target_sem = s_opt["id"]
                    break
            if subjects:
                break

    return {
        "subjects": subjects,
        "options": {
            "academic_years": year_options,
            "semesters": sem_options,
            "selected_year": target_year,
            "selected_sem": target_sem,
        },
    }
