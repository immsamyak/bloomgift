import hashlib
import hmac
import json
import os
import secrets
import sqlite3
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(BASE_DIR, "bouquets.db")
PORT = 8000


def hash_passcode(passcode, salt):
    return hashlib.sha256(f"{salt}:{passcode}".encode("utf-8")).hexdigest()


def strip_secrets(record):
    safe = {k: v for k, v in record.items() if k not in ("ownerKey", "passSalt", "passHash")}
    safe["hasPasscode"] = bool(record.get("passHash"))
    return safe


def init_db():
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS bouquets (
                id TEXT PRIMARY KEY,
                payload TEXT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS trees (
                id TEXT PRIMARY KEY,
                payload TEXT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        """)
        conn.commit()


class BouquetHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=BASE_DIR, **kwargs)

    def _send_json(self, code, data):
        body = json.dumps(data).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PATCH, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def do_PATCH(self):
        return self.do_POST()

    def do_POST(self):
        parsed = urlparse(self.path)
        if parsed.path.startswith("/api/trees/"):
            tid = parsed.path.split("/api/trees/", 1)[1].strip()
            try:
                length = int(self.headers.get("Content-Length", "0"))
                body = json.loads(self.rfile.read(length).decode("utf-8"))
            except Exception:
                return self._send_json(400, {"error": "Invalid JSON"})
            with sqlite3.connect(DB_PATH) as conn:
                row = conn.execute("SELECT payload FROM trees WHERE id = ?", (tid,)).fetchone()
                if not row:
                    return self._send_json(404, {"error": "Tree not found"})
                record = json.loads(row[0])
                if body.get("action") == "unlock":
                    if record.get("mode") != "collect" or not record.get("passHash") or not record.get("passSalt"):
                        return self._send_json(403, {"error": "No owner passcode is set for this tree"})
                    pw = str(body.get("passcode", "")).strip()
                    if not pw or not hmac.compare_digest(hash_passcode(pw, record["passSalt"]), record["passHash"]):
                        return self._send_json(401, {"error": "Incorrect passcode"})
                    return self._send_json(200, {
                        "ok": True,
                        "isOwner": True,
                        "ownerUrl": f"/christmas/index.html?board={tid}&owner={record['ownerKey']}",
                        "data": strip_secrets(record),
                    })
                if record.get("mode") != "collect":
                    return self._send_json(403, {"error": "This tree does not accept new gifts"})
                gifts = record.setdefault("gifts", [])
                if len(gifts) >= 25:
                    return self._send_json(409, {"error": "Tree is full"})
                clean = {
                    "id": secrets.token_hex(4),
                    "label": str(body.get("label", "Gift"))[:28],
                    "from": str(body.get("from", "A friend"))[:32],
                    "message": str(body.get("message", ""))[:240],
                    "box": str(body.get("box", "#c9243b"))[:12],
                    "rib": str(body.get("rib", "#f5d27a"))[:12],
                    "shape": str(body.get("shape", "cube"))[:12],
                    "spot": body.get("spot"),
                    "pos": body.get("pos"),
                    "ang": body.get("ang", 0),
                }
                gifts.append(clean)
                conn.execute("UPDATE trees SET payload = ? WHERE id = ?", (json.dumps(record), tid))
                conn.commit()
            return self._send_json(201, {"ok": True, "count": len(gifts)})

        if parsed.path not in ("/api/bouquets", "/api/trees"):
            return self._send_json(404, {"error": "Not found"})
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > 65536:
                return self._send_json(400, {"error": "Invalid payload size"})
            raw = self.rfile.read(length).decode("utf-8")
            payload = json.loads(raw)
        except Exception:
            return self._send_json(400, {"error": "Invalid JSON"})

        bid = secrets.token_urlsafe(6).replace("_", "x").replace("-", "y")
        table = "trees" if parsed.path == "/api/trees" else "bouquets"
        if table == "trees" and payload.get("mode") == "collect":
            owner_key = secrets.token_urlsafe(8).replace("_", "x").replace("-", "y")
            raw_pass = str(payload.pop("ownerPasscode", "")).strip()
            payload["ownerKey"] = owner_key
            if 4 <= len(raw_pass) <= 32:
                salt = secrets.token_hex(8)
                payload["passSalt"] = salt
                payload["passHash"] = hash_passcode(raw_pass, salt)
            with sqlite3.connect(DB_PATH) as conn:
                conn.execute("INSERT INTO trees (id, payload) VALUES (?, ?)", (bid, json.dumps(payload)))
                conn.commit()
            return self._send_json(201, {
                "id": bid,
                "mode": "collect",
                "hasPasscode": bool(payload.get("passHash")),
                "url": f"/christmas/index.html?board={bid}",
                "ownerUrl": f"/christmas/index.html?board={bid}&owner={owner_key}",
            })
        url = f"/christmas/index.html?tree={bid}" if table == "trees" else f"/bouquet-maker.html?gift={bid}"
        with sqlite3.connect(DB_PATH) as conn:
            conn.execute(f"INSERT INTO {table} (id, payload) VALUES (?, ?)", (bid, json.dumps(payload)))
            conn.commit()
        return self._send_json(201, {"id": bid, "url": url})

    def do_GET(self):
        parsed = urlparse(self.path)
        qs = parse_qs(parsed.query)
        owner = qs.get("owner", [None])[0]
        for prefix, table in (("/api/bouquets/", "bouquets"), ("/api/trees/", "trees")):
            if parsed.path.startswith(prefix):
                bid = parsed.path.split(prefix, 1)[1].strip()
                if not bid:
                    return self._send_json(400, {"error": "Missing id"})
                with sqlite3.connect(DB_PATH) as conn:
                    row = conn.execute(f"SELECT payload, created_at FROM {table} WHERE id = ?", (bid,)).fetchone()
                if not row:
                    return self._send_json(404, {"error": "Not found"})
                record = json.loads(row[0])
                if table == "trees" and record.get("mode") == "collect":
                    is_owner = bool(owner and record.get("ownerKey") and owner == record.get("ownerKey"))
                    safe = strip_secrets(record)
                    if not is_owner:
                        safe["gifts"] = [
                            {k: g.get(k) for k in ("id", "box", "rib", "shape", "spot", "pos", "ang", "from")} | {"locked": True}
                            for g in record.get("gifts", [])
                        ]
                    return self._send_json(200, {"id": bid, "isOwner": is_owner, "data": safe, "created_at": row[1]})
                return self._send_json(200, {"id": bid, "data": record, "created_at": row[1]})
        if parsed.path == "/":
            self.path = "/bouquet-maker.html"
        elif parsed.path in ("/christmas", "/christmas/"):
            self.path = "/christmas/index.html"
        return super().do_GET()


if __name__ == "__main__":
    init_db()
    server = ThreadingHTTPServer(("0.0.0.0", PORT), BouquetHandler)
    print(f"Bouquet server running on http://localhost:{PORT} (DB: {DB_PATH})")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
