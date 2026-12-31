"""Makes feats.npy: Laya's readings of pool.json. Needed again only if the examples or the model change.
LAYA_MODEL=/var/lib/sandboxes/laya/model venv/bin/python laya/readings.py (about 15 minutes)"""
import json, os
import numpy as np
import service as s

pool = json.load(open(s.HERE + "/pool.json"))
np.save(s.HERE + "/feats.npy", s.read([s._tok(f"Task: {e['task']}\nCommand: {e['command']}", truncation=True, max_length=s.WINDOW)["input_ids"] for e in pool]).astype("float16"))
