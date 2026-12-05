import httpx

from api.klerp_client import (
    _build_cookie_jar,
    _extract_cookies_dict,
    is_login_page,
    parse_attendance_register_html,
)


def test_parse_attendance_register_html_preserves_fr_date_and_grouping():
    html = """
    <html><body>
      <table>
        <thead>
          <tr>
            <th>#</th><th>Course Code</th><th>Course Name</th><th>LTPS</th><th>Section</th>
            <th>Year</th><th>Sem</th><th>Fr Date</th><th>Conducted</th><th>Attended</th><th>Absent</th><th>TCBR</th><th>%</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>1</td><td>24EC3112</td><td>DISCRETE TIME SIGNAL PROCESSING</td><td>L</td><td>S-52</td>
            <td>2026-2027</td><td>Odd Sem</td><td>N</td><td>31</td><td>29</td><td>2</td><td>2</td><td>94</td>
          </tr>
          <tr>
            <td>2</td><td>24EC3112</td><td>DISCRETE TIME SIGNAL PROCESSING</td><td>P</td><td>S-52</td>
            <td>2026-2027</td><td>Odd Sem</td><td>Y</td><td>14</td><td>11</td><td>1</td><td>2</td><td>92</td>
          </tr>
        </tbody>
      </table>
    </body></html>
    """
    subjects = parse_attendance_register_html(html)
    assert len(subjects) == 1
    assert subjects[0]["course_code"] == "24EC3112"
    assert len(subjects[0]["components"]) == 2
    assert subjects[0]["components"][0]["fr_date"] == "N"
    assert subjects[0]["components"][0]["conducted"] == 31
    assert subjects[0]["components"][0]["tcbr"] == 2
    assert subjects[0]["components"][1]["fr_date"] == "Y"
    assert subjects[0]["components"][1]["conducted"] == 14
    assert subjects[0]["components"][1]["tcbr"] == 2


def test_extract_cookies_dict_handles_duplicate_names():
    jar = httpx.Cookies()
    jar.set("PHPSESSID", "old", domain="newerp.kluniversity.in", path="/sub")
    jar.set("PHPSESSID", "new", domain="newerp.kluniversity.in", path="/")
    jar.set("_csrf", "token123", domain="newerp.kluniversity.in", path="/")
    extracted = _extract_cookies_dict(jar)
    assert extracted["PHPSESSID"] in {"old", "new"}
    assert extracted["_csrf"] == "token123"


def test_is_login_page_detects_klerp_login_form():
    html = """
    <form id="login-form">
      <input type="text" id="loginFormUserNameID" name="LoginForm[username]">
      <input type="password" id="loginFormPasswordID" name="LoginForm[password]">
    </form>
    """
    assert is_login_page(html, "https://newerp.kluniversity.in/index.php") is True
    assert is_login_page("<html><body>Attendance</body></html>", "https://newerp.kluniversity.in/index.php") is False


def test_build_cookie_jar_replaces_rotated_session_cookies():
    jar = _build_cookie_jar({"PHPSESSID": "old_id", "_csrf": "old_csrf"})
    jar.set("PHPSESSID", "new_id", domain="newerp.kluniversity.in", path="/")
    phpsessids = [c.value for c in jar.jar if c.name == "PHPSESSID"]
    assert phpsessids == ["new_id"]
