"""GitHub REST client used by the orchestrator to open evidence-backed pull requests.

Authentication is a GitHub App installation token held only on the server. The
token *provider* is injected; minting App JWTs (which needs PyJWT + the App's
private key) is not implemented in this build, so `GitHubClient.from_settings`
raises `GitHubNotConfigured` unless a provider is supplied.
"""

import base64
from collections.abc import Callable

import httpx

from app.config import Settings

API = "https://api.github.com"


class GitHubNotConfigured(RuntimeError):
    pass


class GitHubClient:
    def __init__(self, token_provider: Callable[[], str], client: httpx.Client | None = None):
        self._token = token_provider
        self._http = client or httpx.Client(base_url=API, timeout=15)

    @classmethod
    def from_settings(cls, settings: Settings, token_provider: Callable[[], str] | None = None) -> "GitHubClient":
        if not settings.github_configured or token_provider is None:
            raise GitHubNotConfigured("GitHub App credentials or installation token provider missing")
        return cls(token_provider)

    def _headers(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {self._token()}", "Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28"}

    def _req(self, method: str, path: str, **kw) -> dict:
        r = self._http.request(method, path, headers=self._headers(), **kw)
        r.raise_for_status()
        return r.json() if r.content else {}

    def branch_sha(self, repo: str, branch: str) -> str:
        return self._req("GET", f"/repos/{repo}/git/ref/heads/{branch}")["object"]["sha"]

    def create_branch(self, repo: str, name: str, from_sha: str) -> None:
        self._req("POST", f"/repos/{repo}/git/refs", json={"ref": f"refs/heads/{name}", "sha": from_sha})

    def put_file(self, repo: str, path: str, content: str, branch: str, message: str, sha: str | None = None) -> None:
        body = {"message": message, "content": base64.b64encode(content.encode()).decode(), "branch": branch}
        if sha:
            body["sha"] = sha
        self._req("PUT", f"/repos/{repo}/contents/{path}", json=body)

    def open_pull_request(self, repo: str, *, title: str, head: str, base: str, body: str, draft: bool = False) -> dict:
        return self._req("POST", f"/repos/{repo}/pulls", json={"title": title, "head": head, "base": base, "body": body, "draft": draft})

    def comment(self, repo: str, number: int, body: str) -> None:
        self._req("POST", f"/repos/{repo}/issues/{number}/comments", json={"body": body})

    def set_status(self, repo: str, sha: str, state: str, description: str, target_url: str | None = None) -> None:
        self._req("POST", f"/repos/{repo}/statuses/{sha}", json={"state": state, "description": description[:140], "context": "flakehunter/verification", "target_url": target_url})
