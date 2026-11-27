# coding: utf-8
"""Restore the last good data snapshot from an encrypted seed on scrape failure."""
import base64
import json
import os
import pathlib
import sys

sys.stdout.reconfigure(encoding='utf-8')
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
from cryptography.hazmat.primitives import hashes

root = pathlib.Path(__file__).resolve().parent
seed = root / 'data' / 'asu.seed.enc.json'
output = pathlib.Path(os.environ['ASU_OUTPUT'])
blob = json.loads(seed.read_text(encoding='utf-8'))
key = PBKDF2HMAC(
    algorithm=hashes.SHA256(),
    length=32,
    salt=base64.b64decode(blob['salt']),
    iterations=blob['iterations'],
).derive(os.environ['SITE_PASSWORD'].encode('utf-8'))
plain = AESGCM(key).decrypt(base64.b64decode(blob['nonce']), base64.b64decode(blob['ct']), None)
output.parent.mkdir(parents=True, exist_ok=True)
output.write_bytes(plain)
print('restored encrypted snapshot:', len(plain), 'bytes')
