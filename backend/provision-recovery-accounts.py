#!/usr/bin/env python3
"""Provision only two authorized recovery accounts. Input ciphertext; never print credentials."""
import base64, datetime, hashlib, json, os, pathlib, re, secrets, subprocess, sys, urllib.error, urllib.request
os.umask(0o077)
p=pathlib.Path('/root/gps-account-recovery/decrypt.pem')
raw=subprocess.run(['openssl','pkeyutl','-decrypt','-inkey',str(p),'-pkeyopt','rsa_padding_mode:oaep','-pkeyopt','rsa_oaep_md:sha256'], input=base64.b64decode(sys.stdin.read().strip(),validate=True),capture_output=True,check=True).stdout
acc=json.loads(raw)
assert set(acc)=={'owner','demo'}
assert acc['owner'][0]!=acc['demo'][0]
for email,pwd in acc.values():
    assert re.fullmatch(r'[a-z0-9._+%-]+@[a-z0-9.-]+',email) and re.fullmatch(r'[A-Za-z0-9_\-]{32}',pwd)
def quote(s): return "'"+s.replace("'","''")+"'"
def hashed(password):
    salt=secrets.token_bytes(16)
    digest=hashlib.scrypt(password.encode(),salt=salt,n=16384,r=8,p=1,dklen=64,maxmem=64*1024*1024)
    return salt.hex()+':'+digest.hex()
def psql(sql):
    result=subprocess.run(['runuser','-u','postgres','--','psql','-X','-v','ON_ERROR_STOP=1','-d','gps_ecuador','-At'],input=sql.encode(),capture_output=True)
    if result.returncode: raise RuntimeError("Database operation failed; no credentials printed")
    return result.stdout.decode().strip()
owner,demo=acc['owner'],acc['demo']
existing=psql('SELECT count(*) FROM customer_accounts;')
if existing!='0': raise RuntimeError('Existing accounts detected, no accounts changed')
sql="BEGIN;\n"
sql+="ALTER TABLE customer_accounts ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'customer' CHECK (role IN ('customer','admin'));\n"
sql+="INSERT INTO vehicles(name) SELECT 'Demo 1 (ficticio)' WHERE NOT EXISTS (SELECT 1 FROM vehicles WHERE name='Demo 1 (ficticio)');\n"
sql+="INSERT INTO vehicles(name) SELECT 'Demo 2 (ficticio)' WHERE NOT EXISTS (SELECT 1 FROM vehicles WHERE name='Demo 2 (ficticio)');\n"
for i,role in ((owner,'admin'),(demo,'customer')):
    sql+="INSERT INTO customer_accounts(email,password_hash,role) VALUES ("+quote(i[0])+","+quote(hashed(i[1]))+","+quote(role)+");\n"
sql+="INSERT INTO customer_vehicle_access(customer_id,vehicle_id) SELECT a.id,v.id FROM customer_accounts a CROSS JOIN vehicles v WHERE a.email="+quote(owner[0])+" AND v.name IN ('Demo 1 (ficticio)','Demo 2 (ficticio)');\n"
sql+="INSERT INTO customer_vehicle_access(customer_id,vehicle_id) SELECT a.id,v.id FROM customer_accounts a CROSS JOIN vehicles v WHERE a.email="+quote(demo[0])+" AND v.name='Demo 2 (ficticio)';\nCOMMIT;"
psql(sql)
print('TWO_ACCOUNTS_CREATED_ROLE_ASSIGNED')
def request(path,token=None,body=None,expected=200):
    headers={'Accept':'application/json'}
    if token: headers['Authorization']='Bearer '+token
    if body is not None: headers['Content-Type']='application/json'
    req=urllib.request.Request('https://api.gpsecuadorpro.com/api/customer/'+path,data=None if body is None else json.dumps(body).encode(),headers=headers)
    try:
        with urllib.request.urlopen(req,timeout=10) as r:
            if r.status!=expected: raise RuntimeError('Unexpected status')
            return json.loads(r.read()) if expected!=204 else {}
    except urllib.error.HTTPError as e:
        if e.code==expected: return {}
        raise RuntimeError('Unexpected HTTP status '+str(e.code)) from None
tokens=[]
try:
    for a,role in ((owner,'admin'),(demo,'customer')):
        logged=request('login',body={'email':a[0],'password':a[1]})
        token=logged['token']; tokens.append(token)
        assert logged['role']==role and request('me',token)['role']==role
        vs=request('vehicles',token)['vehicles']
        names={v['name'] for v in vs}
        if role=='admin':
            assert {'Demo 1 (ficticio)','Demo 2 (ficticio)'}.issubset(names)
            private=next(v['id'] for v in vs if v['name']=='Demo 1 (ficticio)')
        else:
            assert names=={'Demo 2 (ficticio)'}
            request('phone-position',token,body={'vehicleId':private,'latitude':0.0,'longitude':0.0,'recordedAt':datetime.datetime.now(datetime.timezone.utc).isoformat()},expected=403)
        request('positions',token)
        request('history?vehicleId='+str(vs[0]['id'])+'&from=2026-12-14T00%3A00%3A00Z&to=2026-12-16T00%3A00%3A00Z',token)
        print(role.upper()+'_HTTPS_LOGIN_AND_SCOPE_OK')
finally:
    for tok in tokens:
        try: request('logout',tok,body={},expected=204)
        except Exception: pass
p.unlink()
print('EPHEMERAL_DECRYPTION_KEY_REMOVED')
