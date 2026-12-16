from tests.test_phase1_core import client_and_db  # noqa: F401


def test_self_profile_and_password_change(client_and_db):  # noqa: F811
    client, SessionMaker = client_and_db

    res = client.post(
        "/api/auth/setup",
        json={"username": "admin", "display_name": "系统管理员", "password": ""},
    )
    assert res.status_code == 200
    headers = {"Authorization": f"Bearer {res.json()['access_token']}"}

    # 改显示名
    upd = client.patch("/api/auth/me", headers=headers, json={"display_name": "  老板  "})
    assert upd.status_code == 200
    assert upd.json()["display_name"] == "老板"
    assert client.get("/api/auth/me", headers=headers).json()["display_name"] == "老板"

    # 当前密码为空可留空通过，设置新密码
    ok = client.post(
        "/api/auth/me/password", headers=headers, json={"current_password": "", "new_password": "abc12345"}
    )
    assert ok.status_code == 200
    assert client.post("/api/auth/login", json={"username": "admin", "password": ""}).status_code == 401
    assert client.post("/api/auth/login", json={"username": "admin", "password": "abc12345"}).status_code == 200

    # 当前密码错误被拒绝
    bad = client.post(
        "/api/auth/me/password", headers=headers, json={"current_password": "wrong", "new_password": "x"}
    )
    assert bad.status_code == 400
    assert bad.json()["code"] == "INVALID_CURRENT_PASSWORD" or "当前密码" in str(bad.json())

    # 新密码允许设为空
    back = client.post(
        "/api/auth/me/password", headers=headers, json={"current_password": "abc12345", "new_password": ""}
    )
    assert back.status_code == 200
    assert client.post("/api/auth/login", json={"username": "admin", "password": ""}).status_code == 200

    from app.modules.auth.models import AuditLog

    with SessionMaker() as db:
        actions = {log.action for log in db.query(AuditLog).all()}
        assert "user.update_self" in actions
        assert "user.change_password_self" in actions
