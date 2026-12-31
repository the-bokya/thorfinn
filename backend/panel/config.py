import json, os, subprocess

DATA = os.environ.get("PANEL_DATA", "/var/lib/sandboxes")
POOL = f"{DATA}/pool"
DB = f"{DATA}/panel.db"
JAIL = f"{POOL}/jail"
RAM = "/dev/shm/sandboxes"
BIN = "/opt/sandbox-panel/bin"
KERNEL = f"{POOL}/images/vmlinux"
BASE_IMAGE = f"{POOL}/images/base.ext4"
SECRET = "/etc/sandbox-panel/password"      # the first password of admin. Deleted once they choose their own
KEY = "/etc/sandbox-panel/key"              # opens what is sealed in the database, see seal.py
GW = "10.98.0.1"          # the only host address sandboxes can reach
GW_API, GW_HTTP, GW_TLS = 8800, 8080, 8443
UPSTREAM_DNS = os.environ.get("PANEL_DNS", "127.0.0.53")


def wan():
    r = json.loads(subprocess.check_output(["ip", "-j", "route", "show", "default"]))
    return r[0]["dev"], r[0].get("prefsrc")


WAN, MAIN_IP = wan()
