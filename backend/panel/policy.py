"""Network rules. One order everywhere: explicit deny, then explicit allow, then the default."""
import ipaddress, re
from pydantic import BaseModel, field_validator, model_validator
from typing import Literal

DOMAIN = re.compile(r"^(\*\.)?([a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9_])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$")


def parse_ports(s):
    out = []
    for part in filter(None, re.split(r"[,\s]+", s or "")):
        m = re.fullmatch(r"(\d+)(?:-(\d+))?", part)
        if not m:
            raise ValueError(f"Bad port: {part}")
        a, b = int(m[1]), int(m[2] or m[1])
        if not 1 <= a <= b <= 65535:
            raise ValueError(f"Bad port: {part}")
        out.append((a, b))
    out.sort()
    merged = []
    for a, b in out:
        if merged and a <= merged[-1][1] + 1:
            merged[-1] = (merged[-1][0], max(b, merged[-1][1]))
        else:
            merged.append((a, b))
    return merged


class Rule(BaseModel):
    action: Literal["allow", "deny"]
    type: Literal["domain", "ip"]
    value: str
    ports: str = ""
    proto: Literal["any", "tcp", "udp"] = "any"
    note: str = ""

    @field_validator("ports")
    @classmethod
    def _ports(cls, v):
        return ",".join(f"{a}-{b}" if a != b else str(a) for a, b in parse_ports(v))

    @model_validator(mode="after")
    def _value(self):
        v = self.value.strip().lower().rstrip(".")
        if self.type == "ip":
            v = str(ipaddress.IPv4Network(v, strict=False))
        elif not DOMAIN.match(v):
            raise ValueError(f"Bad domain: {v}. Use example.com, or *.example.com for its subdomains")
        self.value = v
        return self

    def port_ok(self, port, proto="tcp"):
        return self.proto in ("any", proto) and (not self.ports or any(a <= port <= b for a, b in parse_ports(self.ports)))

    def domain_ok(self, host):
        return host.endswith(self.value[1:]) if self.value.startswith("*.") else host == self.value


class Policy(BaseModel):
    default: Literal["allow", "deny"] = "allow"
    rules: list[Rule] = []

    def merged(self, glob):
        return Policy(default=self.default, rules=glob.rules + self.rules)

    @property
    def has_domains(self):
        return any(r.type == "domain" for r in self.rules)

    def decide(self, host, ip, port, proto="tcp"):
        """True if this host (may be None) at this IP and port is allowed."""
        hits = [r for r in self.rules if r.port_ok(port, proto) and
                ((r.type == "domain" and host and r.domain_ok(host)) or (r.type == "ip" and ip and ipaddress.ip_address(ip) in ipaddress.ip_network(r.value)))]
        if any(r.action == "deny" for r in hits):
            return False
        return bool(hits) or self.default == "allow"

    def may_resolve(self, host):
        if any(r.type == "domain" and r.action == "deny" and not r.ports and r.domain_ok(host) for r in self.rules):
            return False
        return self.default == "allow" or any(r.type == "domain" and r.action == "allow" and r.domain_ok(host) for r in self.rules)
