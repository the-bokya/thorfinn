"""An admin for one test run, removed at the end. Tests need nobody's password."""
import atexit, os, secrets, sys
sys.path.insert(0, "/opt/sandbox-panel/backend")
from panel import db, users

NAME = f"e2e-adm-{os.getpid()}"
PW = "test-" + secrets.token_hex(16)
db.me.set(db.one("select * from users where role='admin' and name not like 'e2e-%' order by id limit 1"))
ID = users.add(NAME, "admin")["user"]["id"]
users.set_password(ID, PW, False)
users.change(ID, shared_model=1)


@atexit.register
def _gone():
    if db.one("select 1 from sandboxes where user_id=?", ID) or db.one("select 1 from snapshots where user_id=?", ID):
        print("Left over: sandboxes of", NAME)
        return users.change(ID, disabled=1)
    users.remove(ID)
