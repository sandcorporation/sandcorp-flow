"""없는 /api/… 주소는 HTML 이 아니라 JSON 404 다(#368)."""
import pytest

MESSAGE = "페이지를 찾을 수 없습니다"


@pytest.mark.parametrize("path", ["/api/", "/api/no-such", "/api/no-such/", "/api/tenant/no-such/"])
def test_unknown_api_path_is_json_404(client, path):
    res = client.get(path)
    assert res.status_code == 404
    assert res["Content-Type"].startswith("application/json")
    assert res.json() == {"detail": MESSAGE}


def test_unknown_api_path_post_is_json_404(client):
    res = client.post("/api/no-such", data="{}", content_type="application/json")
    assert res.status_code == 404
    assert res.json() == {"detail": MESSAGE}


def test_unknown_non_api_path_stays_default_html(client):
    res = client.get("/no-such-page/")
    assert res.status_code == 404
    assert res["Content-Type"].startswith("text/html")
