from __future__ import annotations

import asyncio
import base64
import hashlib
import http.cookiejar
import json
import os
import re
import ssl
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from typing import Any, Optional
from urllib.parse import urljoin, urlparse

import httpx
from bs4 import BeautifulSoup
from cryptography.fernet import Fernet, InvalidToken
from fastapi import HTTPException, Request, Response

KLERP_BASE_URL = os.getenv("KLERP_BASE_URL", "https://newerp.kluniversity.in").rstrip("/")
KLERP_PROXY_URL = os.getenv("KLERP_PROXY_URL", "").strip() or None
LOGIN_URL = f"{KLERP_BASE_URL}/index.php?r=site%2Flogin"
CAPTCHA_FALLBACK_URL = f"{KLERP_BASE_URL}/index.php?r=site%2Fcaptcha"
ATTENDANCE_FORM_URL = "index.php?r=studentattendance%2Fstudentdailyattendance%2Fsearchgetinput"
ATTENDANCE_POST_URL = "index.php?r=studentattendance%2Fstudentdailyattendance%2Fcourselist"
TIMETABLE_URL = "index.php?r=timetables%2Funiversitymasteracademictimetableview%2Findividualstudenttimetableget"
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


def _make_async_client(**kwargs: Any) -> httpx.AsyncClient:
    """Create a per-request AsyncClient, honoring optional KLERP_PROXY_URL."""
    if KLERP_PROXY_URL:
        kwargs["proxy"] = KLERP_PROXY_URL
    return httpx.AsyncClient(**kwargs)


def _fetch_url_sync(url: str, timeout: float = 10.0) -> tuple[int, str, bytes]:
    """Fallback stdlib HTTPS fetch bypassing httpx/anyio when connect_tcp stalls."""
    req = urllib.request.Request(url, headers=DEFAULT_HEADERS, method="GET")
    ctx = ssl.create_default_context()
    with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
        return int(resp.status), str(resp.headers.get("Content-Type", "")), resp.read()


async def _request_with_retry(
    client: httpx.AsyncClient,
    method: str,
    url: str,
    *,
    retries: int = 2,
    **kwargs: Any,
) -> httpx.Response:
    """Perform an httpx request with brief retry/backoff for transient KLERP network errors."""
    last_exc: Optional[Exception] = None
    for attempt in range(retries + 1):
        t0 = time.perf_counter()
        try:
            return await client.request(method, url, **kwargs)
        except (
            httpx.ConnectTimeout,
            httpx.ReadTimeout,
            httpx.ConnectError,
            httpx.ReadError,
            httpx.RemoteProtocolError,
        ) as exc:
            elapsed_ms = int((time.perf_counter() - t0) * 1000)
            print(
                f"[klerp] {method} {url} attempt={attempt + 1}/{retries + 1} "
                f"err={type(exc).__name__}({exc}) elapsed_ms={elapsed_ms} "
                f"httpx={httpx.__version__}",
                flush=True,
            )
            last_exc = exc
            if attempt < retries:
                await asyncio.sleep(0.35 * (attempt + 1))
                continue
    if isinstance(last_exc, httpx.TimeoutException):
        raise HTTPException(
            status_code=504,
            detail="KL ERP (newerp.kluniversity.in) timed out while responding. Please try again in a moment.",
        ) from last_exc
    raise HTTPException(
        status_code=503,
        detail="KL ERP (newerp.kluniversity.in) is currently unreachable. Please try again in a moment.",
    ) from last_exc


def _klerp_timeout() -> httpx.Timeout:
    return httpx.Timeout(20.0, connect=8.0)


def _fetch_captcha_sync() -> dict[str, str]:
    """Stdlib HTTPS fallback for fetch_klerp_captcha bypassing httpx/anyio."""
    jar = http.cookiejar.CookieJar()
    ctx = ssl.create_default_context()
    opener = urllib.request.build_opener(
        urllib.request.HTTPCookieProcessor(jar),
        urllib.request.HTTPSHandler(context=ctx),
    )
    req_login = urllib.request.Request(LOGIN_URL, headers=DEFAULT_HEADERS, method="GET")
    with opener.open(req_login, timeout=10.0) as resp:
        login_html = resp.read().decode("utf-8", errors="replace")
    soup = BeautifulSoup(login_html, "html.parser")
    csrf = extract_csrf(login_html)
    cap_img = (
        soup.find("img", id="loginFormCaptcha-image")
        or soup.find("img", id="loginform-captcha-image")
        or soup.find("img", src=re.compile(r"captcha", re.I))
    )
    cap_src = (
        urljoin(f"{KLERP_BASE_URL}/", str(cap_img["src"]))
        if cap_img and cap_img.get("src")
        else CAPTCHA_FALLBACK_URL
    )
    req_cap = urllib.request.Request(cap_src, headers=DEFAULT_HEADERS, method="GET")
    with opener.open(req_cap, timeout=10.0) as resp_cap:
        cap_bytes = resp_cap.read()
        raw_ct = str(resp_cap.headers.get("Content-Type", "image/png"))
    content_type = raw_ct.split(";")[0].strip() or "image/png"
    b64 = base64.b64encode(cap_bytes).decode("ascii")
    cookies = {c.name: c.value for c in jar if c.value is not None}
    captcha_token = encrypt_payload({"csrf": csrf, "cookies": cookies})
    return {
        "image_data_url": f"data:{content_type};base64,{b64}",
        "captcha_token": captcha_token,
    }


async def fetch_klerp_captcha() -> dict[str, str]:
    """
    Fetch KLERP login page and CAPTCHA image, returning a base64 data URL
    and an encrypted pre-login token containing CSRF + session cookies.
    """
    try:
        async with _make_async_client(
            headers=DEFAULT_HEADERS,
            follow_redirects=True,
            timeout=_klerp_timeout(),
        ) as client:
            r_login = await _request_with_retry(client, "GET", LOGIN_URL, retries=1)
            if r_login.status_code >= 500:
                raise HTTPException(
                    status_code=502,
                    detail=f"KL ERP returned an error ({r_login.status_code}) while loading the login page.",
                )
            soup = BeautifulSoup(r_login.text, "html.parser")
            csrf = extract_csrf(r_login.text)
            cap_img = (
                soup.find("img", id="loginFormCaptcha-image")
                or soup.find("img", id="loginform-captcha-image")
                or soup.find("img", src=re.compile(r"captcha", re.I))
            )
            cap_src = (
                urljoin(f"{KLERP_BASE_URL}/", str(cap_img["src"]))
                if cap_img and cap_img.get("src")
                else CAPTCHA_FALLBACK_URL
            )
            r_cap = await _request_with_retry(client, "GET", cap_src, retries=1)
            if r_cap.status_code >= 400 or not r_cap.content:
                raise HTTPException(
                    status_code=502,
                    detail=f"KL ERP failed to return a CAPTCHA image (status {r_cap.status_code}).",
                )
            content_type = r_cap.headers.get("content-type", "image/png").split(";")[0].strip() or "image/png"
            if not content_type.startswith("image/"):
                raise HTTPException(
                    status_code=502,
                    detail="KL ERP did not return a valid CAPTCHA image. Please retry.",
                )
            b64 = base64.b64encode(r_cap.content).decode("ascii")
            cookies = _extract_cookies_dict(client.cookies)
            captcha_token = encrypt_payload({"csrf": csrf, "cookies": cookies})
            return {
                "image_data_url": f"data:{content_type};base64,{b64}",
                "captcha_token": captcha_token,
            }
    except HTTPException as exc:
        if exc.status_code in (503, 504) and not KLERP_PROXY_URL:
            t0 = time.perf_counter()
            try:
                res = await asyncio.to_thread(_fetch_captcha_sync)
                print(
                    f"[klerp] stdlib fallback SUCCEEDED elapsed_ms={int((time.perf_counter() - t0) * 1000)}",
                    flush=True,
                )
                return res
            except Exception as fb_exc:
                print(
                    f"[klerp] stdlib fallback FAILED err={type(fb_exc).__name__}({fb_exc}) "
                    f"elapsed_ms={int((time.perf_counter() - t0) * 1000)}",
                    flush=True,
                )
        raise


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

    async with _make_async_client(
        headers=DEFAULT_HEADERS,
        cookies=_build_cookie_jar(pre_cookies),
        follow_redirects=True,
        timeout=_klerp_timeout(),
    ) as client:
        payload = {
            "_csrf": csrf,
            "LoginForm[username]": username.strip(),
            "LoginForm[password]": password,
            "LoginForm[captcha]": captcha_text,
            "LoginForm[rememberMe]": "0",
        }
        r_post = await _request_with_retry(
            client,
            "POST",
            LOGIN_URL,
            retries=1,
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
        async with _make_async_client(
            headers=DEFAULT_HEADERS,
            cookies=_build_cookie_jar(self.cookies),
            follow_redirects=True,
            timeout=_klerp_timeout(),
        ) as client:
            res = await _request_with_retry(client, "GET", url, retries=1)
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
        async with _make_async_client(
            headers=DEFAULT_HEADERS,
            cookies=_build_cookie_jar(self.cookies),
            follow_redirects=True,
            timeout=_klerp_timeout(),
        ) as client:
            res = await _request_with_retry(
                client,
                "POST",
                url,
                retries=1,
                data=data,
                headers=headers,
            )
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
            reg_link: Optional[str] = None
            if len(tds) > 13:
                a_tag = tds[13].find("a", href=True)
                if a_tag:
                    href = str(a_tag["href"]).strip()
                    if href and href != "#":
                        reg_link = href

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
                    "register_url": reg_link,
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
                "register_url": row["register_url"],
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


KL_PERIOD_TIMES: dict[int, tuple[str, str]] = {
    1: ("07:10", "08:00"),
    2: ("08:00", "08:50"),
    3: ("09:20", "10:10"),
    4: ("10:10", "11:00"),
    5: ("11:10", "12:00"),
    6: ("12:00", "12:50"),
    7: ("13:45", "14:35"),
    8: ("14:35", "15:25"),
    9: ("15:40", "16:30"),
    10: ("16:30", "17:20"),
    11: ("17:20", "18:10"),
    12: ("18:10", "19:00"),
    13: ("19:00", "19:50"),
}

DAY_ORDER = ["MON", "TUE", "WED", "THU", "FRI", "SAT"]


def _extract_slot_course_code(slot_text: str) -> str:
    raw = clean_text(slot_text).upper()
    if not raw:
        return ""
    head = raw.split("-")[0].strip()
    head = re.sub(r"\(\s*[A-Z0-9]+\s*\)", "", head).strip()
    m = re.match(r"^([A-Z0-9]{4,14})\b", head)
    if m:
        return m.group(1)
    return re.sub(r"\s+", "", head)


def _extract_slot_ltps(slot_text: str) -> str:
    txt = clean_text(slot_text).upper()
    if not txt:
        return "L"
    paren = re.search(r"\(\s*([LTPS])\s*\)", txt)
    if paren:
        return paren.group(1)
    parts = [p.strip() for p in txt.split("-")]
    for p in parts[1:]:
        if p in ("L", "LEC", "LECTURE", "THEORY"):
            return "L"
        if p in ("P", "LAB", "PRACTICAL", "PRAC"):
            return "P"
        if p in ("T", "TUT", "TUTORIAL"):
            return "T"
        if p in ("S", "SKILL", "SKILLING"):
            return "S"
        if len(p) >= 2 and p[0] in ("L", "P", "T", "S") and p[1:].isdigit():
            return p[0]
    if re.search(r"\b(LAB|PRACTICAL|PRAC)\b", txt) or re.search(r"(?:^|[\s\-/])P(?:$|[\s\-/])", txt):
        return "P"
    if re.search(r"\b(TUTORIAL|TUT)\b", txt) or re.search(r"(?:^|[\s\-/])T(?:$|[\s\-/])", txt):
        return "T"
    if re.search(r"\b(SKILL|SKILLING)\b", txt) or re.search(r"(?:^|[\s\-/])S(?:$|[\s\-/])", txt):
        return "S"
    return "L"


def parse_timetable_html(html: str) -> dict[str, Any]:
    soup = BeautifulSoup(html, "html.parser")
    weekly: dict[str, list[dict[str, Any]]] = {d: [] for d in DAY_ORDER}

    for table in soup.find_all("table"):
        text = clean_text(table.get_text()).upper()
        if "MON" not in text or "TUE" not in text:
            continue

        for tr in table.find_all("tr"):
            cells = tr.find_all(["th", "td"])
            if len(cells) < 2:
                continue
            day_label = clean_text(cells[0].get_text()).upper()[:3]
            if day_label not in weekly:
                continue

            raw_slots: list[dict[str, Any]] = []
            p_idx = 1
            for td in cells[1:]:
                colspan_raw = td.get("colspan")
                try:
                    span = max(1, int(colspan_raw)) if colspan_raw else 1
                except (TypeError, ValueError):
                    span = 1

                period_start = p_idx
                period_end = p_idx + span - 1
                p_idx += span

                slot_text = clean_text(td.get_text(" ", strip=True))
                if not slot_text or slot_text.upper() in ("-", "—", "FREE", "BREAK", "LUNCH"):
                    continue

                start_t = KL_PERIOD_TIMES.get(period_start, (f"P{period_start}", f"P{period_start}"))[0]
                end_t = KL_PERIOD_TIMES.get(period_end, (f"P{period_end}", f"P{period_end}"))[1]
                parts = slot_text.split("-")
                course_code = _extract_slot_course_code(slot_text)
                room = parts[-1].strip() if len(parts) >= 3 else ""
                ltps = _extract_slot_ltps(slot_text)
                raw_slots.append(
                    {
                        "day": day_label,
                        "period_start": period_start,
                        "period_end": period_end,
                        "periods": span,
                        "start_time": start_t,
                        "end_time": end_t,
                        "course_code": course_code,
                        "ltps": ltps,
                        "room": room,
                        "label": slot_text,
                    }
                )

            merged: list[dict[str, Any]] = []
            for slot in raw_slots:
                if (
                    merged
                    and merged[-1]["course_code"] == slot["course_code"]
                    and merged[-1]["ltps"] == slot["ltps"]
                    and merged[-1]["label"] == slot["label"]
                    and merged[-1]["period_end"] + 1 == slot["period_start"]
                ):
                    merged[-1]["period_end"] = slot["period_end"]
                    merged[-1]["end_time"] = slot["end_time"]
                    merged[-1]["periods"] = merged[-1]["period_end"] - merged[-1]["period_start"] + 1
                else:
                    slot["periods"] = slot["period_end"] - slot["period_start"] + 1
                    merged.append(slot)
            weekly[day_label] = merged
        break

    ist_tz = timezone(timedelta(hours=5, minutes=30))
    now_ist = datetime.now(ist_tz)
    today_key = DAY_ORDER[min(now_ist.weekday(), 5)]
    return {
        "weekly": weekly,
        "today_day": today_key,
        "today": weekly.get(today_key, []),
    }


async def fetch_timetable(
    client: KLERPClient,
    year_id: str = "",
    sem_id: str = "",
) -> dict[str, Any]:
    target_year = str(year_id).strip() or "29"
    target_sem = str(sem_id).strip() or "1"
    param_url = (
        f"{TIMETABLE_URL}"
        f"&UniversityMasterAcademicTimetableView%5Bacademicyear%5D={target_year}"
        f"&UniversityMasterAcademicTimetableView%5Bsemesterid%5D={target_sem}"
    )
    res = await client.get(param_url)
    parsed = parse_timetable_html(res.text)
    if any(parsed.get("weekly", {}).values()):
        return parsed

    try:
        csrf = extract_csrf(res.text)
        posted = await client.post(
            TIMETABLE_URL,
            data={
                "_csrf": csrf,
                "DynamicModel[academicyear]": target_year,
                "DynamicModel[semesterid]": target_sem,
            },
        )
        if posted and posted.text:
            parsed = parse_timetable_html(posted.text)
    except Exception:
        pass
    return parsed


_REGISTER_HEADER_RE = re.compile(
    r"(\d{1,2})[/\-](\d{1,2})[/\-](\d{2,4})\s+H\s*(\d{1,2})",
    re.IGNORECASE,
)


def parse_course_register_html(html: str) -> list[dict[str, Any]]:
    """
    Parse KLERP 'Course Attendance register' popup HTML where columns are formatted
    like '08/08/26 H 10' and cells contain 'P', 'A', '-', 'OD', etc.
    Returns [{ "date": "YYYY-MM-DD", "hour": int, "status": str }, ...].
    """
    soup = BeautifulSoup(html, "html.parser")
    entries: list[dict[str, Any]] = []

    for table in soup.find_all("table"):
        headers: list[str] = []
        thead = table.find("thead")
        if thead:
            tr = thead.find("tr")
            if tr:
                headers = [clean_text(c.get_text()) for c in tr.find_all(["th", "td"])]
        if not headers:
            first_tr = table.find("tr")
            if first_tr:
                headers = [clean_text(c.get_text()) for c in first_tr.find_all(["th", "td"])]

        col_meta: dict[int, tuple[str, int]] = {}
        for idx, h in enumerate(headers):
            m = _REGISTER_HEADER_RE.search(h)
            if m:
                day = int(m.group(1))
                month = int(m.group(2))
                yr_raw = int(m.group(3))
                year = 2000 + yr_raw if yr_raw < 100 else yr_raw
                hour = int(m.group(4))
                col_meta[idx] = (f"{year:04d}-{month:02d}-{day:02d}", hour)

        if not col_meta:
            continue

        tbody = table.find("tbody") or table
        for tr in tbody.find_all("tr"):
            if tr.find("th") and not tr.find("td"):
                continue
            tds = tr.find_all("td")
            if not tds:
                continue
            for idx, (iso_date, hour) in col_meta.items():
                if idx < len(tds):
                    raw_val = clean_text(tds[idx].get_text()).upper()
                    status = raw_val if raw_val else "-"
                    entries.append({"date": iso_date, "hour": hour, "status": status})

    return entries


def _is_safe_klerp_register_url(url: str) -> bool:
    raw = (url or "").strip()
    if not raw or raw == "#":
        return False
    if raw.startswith("index.php") or raw.startswith("/index.php"):
        return True
    parsed = urlparse(raw)
    klerp_host = (urlparse(KLERP_BASE_URL).hostname or "newerp.kluniversity.in").lower()
    return parsed.scheme in ("http", "https") and (parsed.hostname or "").lower() == klerp_host


async def fetch_today_attendance_status(
    client: KLERPClient,
    components: list[dict[str, str]],
    target_date: str,
) -> dict[str, list[dict[str, Any]]]:
    """
    Deduplicate and concurrently fetch only the requested Register popup URLs,
    returning per-hour statuses matching `target_date` (YYYY-MM-DD).
    """
    unique_urls: dict[str, list[str]] = {}
    statuses: dict[str, list[dict[str, Any]]] = {}

    for comp in components:
        key = (comp.get("key") or "").strip()
        url = (comp.get("register_url") or "").strip()
        if not key:
            continue
        statuses[key] = []
        if _is_safe_klerp_register_url(url):
            unique_urls.setdefault(url, []).append(key)

    if not unique_urls:
        return statuses

    sem = asyncio.Semaphore(6)

    async def _fetch_one(url: str) -> tuple[str, list[dict[str, Any]]]:
        async with sem:
            try:
                res = await client.get(url)
                if getattr(res, "status_code", 200) == 200:
                    parsed = parse_course_register_html(res.text)
                    day_entries = [
                        {"hour": e["hour"], "status": e["status"]}
                        for e in parsed
                        if e["date"] == target_date and e["status"] not in ("-", "")
                    ]
                    day_entries.sort(key=lambda x: x["hour"])
                    return url, day_entries
            except Exception:
                pass
            return url, []

    results = await asyncio.gather(*[_fetch_one(u) for u in unique_urls])
    for url, day_entries in results:
        for key in unique_urls.get(url, []):
            statuses[key] = day_entries

    return statuses
