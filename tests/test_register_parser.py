from fastapi.testclient import TestClient

from api.index import app
from api.klerp_client import (
    COOKIE_SESSION,
    encrypt_payload,
    parse_attendance_register_html,
    parse_course_register_html,
)


def test_parse_course_register_html_extracts_dates_hours_and_statuses():
    html = """
    <html><body>
      <table>
        <thead>
          <tr>
            <th>#</th>
            <th>Student ID</th>
            <th>08/08/26 H 10</th>
            <th>08/08/26 H 11</th>
            <th>05/12/26 H 8</th>
            <th>05/12/26 H 9</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>1</td>
            <td>2400040466</td>
            <td>P</td>
            <td>A</td>
            <td>P</td>
            <td>-</td>
          </tr>
        </tbody>
      </table>
    </body></html>
    """
    entries = parse_course_register_html(html)
    assert entries == [
        {"date": "2026-08-08", "hour": 10, "status": "P"},
        {"date": "2026-08-08", "hour": 11, "status": "A"},
        {"date": "2026-12-05", "hour": 8, "status": "P"},
        {"date": "2026-12-05", "hour": 9, "status": "-"},
    ]


def test_parse_attendance_register_html_captures_register_url():
    html = """
    <html><body>
      <table>
        <thead>
          <tr>
            <th>#</th><th>Course Code</th><th>Course Name</th><th>LTPS</th><th>Section</th>
            <th>Year</th><th>Sem</th><th>Fr Date</th><th>Conducted</th><th>Attended</th><th>Absent</th><th>TCBR</th><th>%</th><th>Register</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>1</td><td>24EC2229F</td><td>EMBEDDED SYSTEMS</td><td>P</td><td>S-12</td>
            <td>2026-2027</td><td>Odd Sem</td><td>N</td><td>14</td><td>12</td><td>2</td><td>0</td><td>86</td>
            <td><a href="index.php?r=studentattendance%2Fstudentdailyattendance%2Fcourseattendanceregister&id=42">Register</a></td>
          </tr>
        </tbody>
      </table>
    </body></html>
    """
    subjects = parse_attendance_register_html(html)
    assert len(subjects) == 1
    assert subjects[0]["components"][0]["register_url"] == (
        "index.php?r=studentattendance%2Fstudentdailyattendance%2Fcourseattendanceregister&id=42"
    )


def test_today_status_endpoint_handles_unposted_date_cleanly(monkeypatch):
    class FakeResp:
        status_code = 200
        text = """
        <table>
          <thead><tr><th>#</th><th>08/08/26 H 10</th></tr></thead>
          <tbody><tr><td>1</td><td>P</td></tr></tbody>
        </table>
        """

    async def fake_get(self, path_or_url: str):
        return FakeResp()

    monkeypatch.setattr("api.klerp_client.KLERPClient.get", fake_get)

    token = encrypt_payload(
        {
            "username": "2400040466",
            "student_name": "Test Student",
            "cookies": {"PHPSESSID": "abc"},
        }
    )
    client = TestClient(app)
    client.cookies.set(COOKIE_SESSION, token)
    res = client.post(
        "/api/attendance/today-status",
        json={
            "date": "2026-12-05",
            "components": [
                {
                    "key": "24EC2229F:P",
                    "register_url": "index.php?r=studentattendance%2Fstudentdailyattendance%2Fcourseattendanceregister&id=42",
                }
            ],
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["date"] == "2026-12-05"
    assert body["statuses"]["24EC2229F:P"] == []
