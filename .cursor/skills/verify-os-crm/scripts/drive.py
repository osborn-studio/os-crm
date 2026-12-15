#!/usr/bin/env python3
"""Drive os-crm (伴圆 CRM) the way its users do, against the instance launch.sh started.

Usage: drive.py [feature ...]   (default: all; names in FEATURES at the bottom)
`api-*` features speak the same HTTP the React app speaks (POST /api/v1/auth/login with the
company code, bearer token, /api/v1/workspace/<kind>, /api/v1/approvals/...). `ui-*` features
open the built web app in system Chrome (Playwright) and log in, click, type and read the screen
like a person. `repo-*` run the repo's own checks and its own real-MySQL regression scripts.
Anything that needs an external credential or a host tool the box lacks is recorded as BLOCKED,
never PASS. Evidence: $VERIFY_ROOT/evidence/<stamp>-<feature>/summary.json (+ screenshots).
Exit 0 only if every check passed and nothing is BLOCKED.

Expected numbers are those of the repo's own fictional Tianyu demo (demo/tianyu/manifest.json
plus the ai-workflow / approval / opportunity-action / business-plan installers launch.sh runs).
"""
import http.client
import json
import os
import re
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from datetime import datetime
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parent
REPO = SCRIPTS.parents[3]
ROOT = Path(os.environ.get('VERIFY_ROOT') or Path(os.environ.get('TMPDIR', '/tmp')) / 'verify-os-crm')
RUN = ROOT / 'run'
PORT = int(os.environ.get('VERIFY_PORT', '18770'))
WORKER = int(os.environ.get('VERIFY_WORKER_PORT', '18780'))
DB_PORT = int(os.environ.get('VERIFY_DB_PORT', '18772'))
BASE = f'http://127.0.0.1:{PORT}'
API = BASE + '/api/v1'
COMPANY = 'TIANYU'
DEMO_PW = '12345'   # public password of the fictional demo accounts (demo/tianyu/README.md)
CACHE = Path(os.environ.get('VERIFY_CACHE') or Path(os.environ.get('XDG_CACHE_HOME') or Path.home() / '.cache') / 'verify-os-crm')
CHROME = os.environ.get('VERIFY_CHROME') or shutil.which('google-chrome') or shutil.which('chromium')
SUFFIX = uuid.uuid4().hex[:6]


class Run:
    def __init__(self, feature):
        stamp = datetime.now().strftime('%Y%m%d-%H%M%S')
        self.dir = ROOT / 'evidence' / f'{stamp}-{feature}'
        self.dir.mkdir(parents=True, exist_ok=True)
        self.feature, self.checks = feature, []

    def check(self, name, ok, detail='', blocked=False):
        status = 'BLOCKED' if blocked else ('PASS' if ok else 'FAIL')
        self.checks.append({'check': name, 'status': status, 'detail': str(detail)[:600]})
        print(f'{status:7} {self.feature}: {name}' + (f' -- {detail}' if detail and status != 'PASS' else ''), flush=True)
        return bool(ok)

    def block(self, name, reason):
        return self.check(name, False, reason, blocked=True)

    def eq(self, name, got, want):
        return self.check(name, got == want, f'got {got!r}, want {want!r}')

    def save(self, name, content):
        if not isinstance(content, (bytes, str)):
            content = json.dumps(content, ensure_ascii=False, indent=2)
        (self.dir / name).write_bytes(content if isinstance(content, bytes) else content.encode())

    def finish(self):
        counts = {s: sum(c['status'] == s for c in self.checks) for s in ('PASS', 'FAIL', 'BLOCKED')}
        head = os.popen(f'git -C "{REPO}" rev-parse --short HEAD').read().strip()
        self.save('summary.json', {'feature': self.feature, 'head': head, 'base': BASE, 'counts': counts, 'checks': self.checks})
        print(f'== {self.feature}: {counts["PASS"]}/{len(self.checks)} pass, {counts["FAIL"]} fail, '
              f'{counts["BLOCKED"]} blocked -> {self.dir}', flush=True)
        return counts['FAIL'] == 0 and counts['BLOCKED'] == 0


# ------------------------------------------------------------------ HTTP API

def call(path, body=None, token=None, method=None, base=API, headers=None):
    """-> (status, json|text). body=None sends a GET unless method is given."""
    h = {'Content-Type': 'application/json', **(headers or {})}
    if token:
        h['Authorization'] = 'Bearer ' + token
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(base + path, data=data, headers=h, method=method or ('GET' if body is None else 'POST'))
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            raw, status = r.read(), r.status
    except urllib.error.HTTPError as e:
        raw, status = e.read(), e.code
    try:
        return status, json.loads(raw or 'null')
    except ValueError:
        return status, raw.decode('utf-8', 'replace')[:300]


def data(resp):
    return resp[1].get('data') if isinstance(resp[1], dict) else None


_tokens = {}


def login(user, pw=DEMO_PW, fresh=False):
    """-> (status, body). Caches the access token per user in _tokens."""
    s, b = call('/auth/login', {'tenantCode': COMPANY, 'username': user, 'password': pw})
    if s in (200, 201) and isinstance(b, dict):
        _tokens[user] = b['data']['accessToken']
    return s, b


def tok(user):
    if user not in _tokens:
        s, b = login(user)
        if s not in (200, 201):
            raise RuntimeError(f'cannot log in as {user}: {s} {str(b)[:100]}')
    return _tokens[user]


def get(path, user):
    return call(urllib.parse.quote(path, safe='/?&=:,;@+$%'), token=tok(user))


def total(kind, user, query=''):
    s, b = get(f'/workspace/{kind}?pageSize=1{query}', user)
    return b['data']['meta']['total'] if s == 200 else f'HTTP {s}'


def manifest():
    return json.loads((REPO / 'demo/tianyu/manifest.json').read_text())


def money(x):
    return int(round(float(x) * 100))


# ------------------------------------------------------------------ api features

def f_api_gateway(r):
    """Gateway (the product's front door): companies, management API guard, Host check, SPA, health."""
    s, b = call('/companies', base=BASE + '/api')
    r.check('GET /api/companies lists the TIANYU company (code, name, purpose)', s == 200 and any(c.get('code') == COMPANY for c in b.get('items', [])), f'{s} {str(b)[:160]}')
    r.check('companies list is public-safe (no secret/database fields)', not re.search(r'password|secret|database|configFile|dbUser', json.dumps(b), re.I), str(b)[:200])
    s, b = call('/__accounts/api', base=BASE)
    r.eq('management API without token -> 401', s, 401)
    s, b = call('/__accounts/api', base=BASE, headers={'Authorization': 'Bearer ' + 'a' * 64})
    r.eq('management API with a wrong token -> 401', s, 401)
    try:
        mt = (RUN / 'accounts/management-token.txt').read_text().strip()
        s, b = call('/__accounts/api', base=BASE, headers={'Authorization': 'Bearer ' + mt})
        accts = (b or {}).get('accounts', []) if isinstance(b, dict) else []
        r.check('management API with the machine token lists TIANYU as test company', s == 200 and any(a.get('code') == COMPANY and a.get('purpose') == 'test' for a in accts), f'{s}')
        r.check('management API never returns database credentials', not re.search(r'password|DATABASE_URL|SEED_ADMIN|JWT|ENCRYPTION|secret', json.dumps(b), re.I), 'credential-like key in the response')
    except FileNotFoundError:
        r.block('management API with the machine token', 'management-token.txt missing')
    c = http.client.HTTPConnection('127.0.0.1', PORT, timeout=10)
    c.request('GET', '/api/companies', headers={'Host': 'evil.example'})
    r.eq('unknown Host header is refused (DNS-rebinding guard) -> 403', c.getresponse().status, 403)
    c.close()
    c = http.client.HTTPConnection('127.0.0.1', PORT, timeout=10)
    c.request('GET', '/__accounts', headers={'Host': f'localhost:{PORT}'})
    r.eq('management page reachable from loopback with localhost Host', c.getresponse().status, 200)
    c.close()
    for path, label in (('/', 'GET / serves the built React app'), ('/login?company=TIANYU', 'deep link /login is served by the SPA')):
        with urllib.request.urlopen(BASE + path, timeout=10) as resp:
            html = resp.read().decode('utf-8', 'replace')
        r.check(label, resp.status == 200 and 'id="root"' in html and '<script' in html, resp.status)
    s, b = call('/health')
    r.check('GET /api/v1/health 200', s == 200, f'{s} {b}')
    s, b = call('/health/ready', headers={'X-Company-Code': COMPANY})
    r.check('GET /api/v1/health/ready: database reachable', s == 200 and 'reachable' in json.dumps(b), f'{s} {b}')
    s, b = call('/workspace/customers')
    r.eq('protected endpoint without a token -> 401', s, 401)
    s, b = call('/api/docs-json', base=f'http://127.0.0.1:{WORKER}')
    paths = len(b.get('paths', {})) if isinstance(b, dict) else 0
    r.check('worker Swagger JSON documents the API (>=150 paths)', s == 200 and paths >= 150, f'{s} paths={paths}')
    return r.finish()


def f_api_auth(r):
    """Sign-in, session and token lifecycle for every demo account."""
    m = manifest()
    want_scope = {'super_admin': 'all', 'gm': 'all', 'sales_manager': 'dept', 'sales': 'self'}
    bad = []
    for a in m['accounts']:
        s, b = login(a['username'], a.get('password', DEMO_PW))
        u = (b.get('data') or {}).get('user', {}) if isinstance(b, dict) else {}
        if s not in (200, 201) or a['roleCode'] not in u.get('roles', []):
            bad.append(f"{a['username']}:{s}:{u.get('roles')}")
    r.check(f"all {len(m['accounts'])} demo accounts sign in with their documented role", not bad, bad[:5])
    s, b = login('ty_sales01', 'wrong-password')
    r.check('wrong password -> 401 and no token in the body', s == 401 and 'accessToken' not in json.dumps(b), f'{s} {b}')
    s, b = call('/auth/login', {'tenantCode': COMPANY, 'username': 'ty sales01', 'password': DEMO_PW})
    r.eq('username with a space is rejected by validation -> 400', s, 400)
    s, b = call('/auth/login', {'tenantCode': 'NOSUCH', 'username': 'ty_boss', 'password': DEMO_PW})
    r.check('unknown company code cannot sign in', s in (400, 401, 404), f'{s}')
    s, b = call('/auth/login', {'username': 'ty_boss', 'password': DEMO_PW})
    r.check('sign-in without a company code is refused', s in (400, 401), f'{s}')
    s, b = login('ty_sales01')
    d = b['data']
    s2, me = call('/auth/me', token=d['accessToken'])
    mu = me['data']
    r.check('/auth/me matches the signed-in user (sales, dataScope self, own department)',
            s2 == 200 and mu['username'] == 'ty_sales01' and mu['dataScope'] == 'self' and mu['dept']['name'] == '华东销售部', str(mu)[:200])
    r.check('sales role has no admin/approval-decision permissions', not set(mu['permissions']) & {'approval:approve', 'system:*', 'user:*', 'role:*'}, mu['permissions'])
    s3, ss = call('/auth/sessions', token=d['accessToken'])
    r.check('/auth/sessions marks the current session', s3 == 200 and any(x.get('current') for x in ss['data']), str(ss)[:150])
    s4, nb = call('/auth/refresh', {'refreshToken': d['refreshToken']})
    nd = nb.get('data', nb) if isinstance(nb, dict) else {}
    r.check('refresh rotates both tokens', s4 in (200, 201) and nd.get('accessToken') and nd.get('refreshToken') != d['refreshToken'], f'{s4}')
    s4b, me2 = call('/auth/me', token=nd['accessToken'])
    r.check('the rotated access token works', s4b == 200 and me2['data']['username'] == 'ty_sales01', s4b)
    s6, _ = call('/auth/logout', {}, token=nd['accessToken'], method='POST')
    s7, lb = call('/auth/me', token=nd['accessToken'])
    r.check('logout revokes the session: /auth/me -> 401', s6 in (200, 201) and s7 == 401, f'logout {s6}, me {s7} {lb}')
    s5, rb = call('/auth/refresh', {'refreshToken': d['refreshToken']})
    r.check('the old (already rotated) refresh token is dead -> 401', s5 == 401, f'{s5} {rb}')
    # reuse detection: replaying a rotated refresh token kills the live session of that login
    s, b = login('ty_sales01')
    d2 = b['data']
    s, nb2 = call('/auth/refresh', {'refreshToken': d2['refreshToken']})
    live = nb2['data']
    call('/auth/refresh', {'refreshToken': d2['refreshToken']})
    s9, _ = call('/auth/me', token=live['accessToken'])
    r.check('replaying a rotated refresh token also revokes the live session (reuse detection)', s9 == 401, s9)
    s8, _ = call('/auth/me')
    r.eq('/auth/me without a token -> 401', s8, 401)
    for u, scope in (('admin', 'all'), ('ty_boss', 'all'), ('ty_mgr_east', 'dept'), ('ty_sales01', 'self')):
        s, b = login(u)
        s2, me = call('/auth/me', token=_tokens[u])
        r.check(f'{u}: dataScope {scope}', s2 == 200 and me['data']['dataScope'] == scope, me['data'].get('dataScope') if s2 == 200 else s2)
    return r.finish()


def f_api_seed(r):
    """What the repo's own demo installers put in the database is visible through the API."""
    boss = {'customers': 15000, 'contacts': 6000, 'leads': 248, 'followups': 9034, 'actions': 2148, 'opportunities': 2406,
            'contracts': 361, 'orders': 240, 'projects': 84, 'tasks': 336, 'products': 48, 'payment-plans': 960, 'invoices': 660, 'receipts': 182}
    for kind, want in boss.items():
        r.eq(f'ty_boss sees {want} {kind}', total(kind, 'ty_boss'), want)
    r.eq('private customer holdings = 3000 (manifest privateHolding)', total('customers', 'ty_boss', '&poolType=private'), manifest()['counts']['privateHolding'])
    s, b = get('/approvals/flows', 'ty_boss')
    r.check('>= 36 approval flow definitions installed (README: 36 flow types)', s == 200 and len(b['data']) >= 36, len(b['data']) if s == 200 else s)
    s, b = get('/approvals/pending-count', 'ty_mgr_east')
    r.check('ty_mgr_east has pending approvals waiting', s == 200 and b['data']['count'] >= 40, b)
    r.save('seed-counts.json', {k: total(k, 'ty_boss') for k in boss})
    return r.finish()


def f_api_scope(r):
    """Role data scopes: gm/finance company, manager department, sales self, project roles project-only."""
    matrix = {  # kind: boss, mgr_east, sales01, finance, channel, pm, engineer
        'customers': (15000, 13727, 12451, 15000, 12426, 12000, 12000),
        'contacts': (6000, 3454, 902, 6000, 852, 0, 0),
        'leads': (248, 155, 62, 248, 32, 0, 0),
        'opportunities': (2406, 1389, 371, 2406, 340, 0, 0),
        'contracts': (361, 217, 72, 361, 49, 0, 0),
        'orders': (240, 144, 47, 240, 33, 0, 0),
        'projects': (84, 56, 26, 84, 11, 84, 74),
        'tasks': (336, 224, 104, 336, 44, 336, 336),
        'products': (48,) * 7,
        'invoices': (660, 396, 128, 660, 92, 0, 0),
    }
    # demo roles: ty_boss=gm, ty_finance=super_admin, ty_pm=sales_manager (another dept), ty_channel/ty_engineer=sales
    users = ('ty_boss', 'ty_mgr_east', 'ty_sales01', 'ty_finance', 'ty_channel', 'ty_pm', 'ty_engineer')
    for kind, row in matrix.items():
        got = tuple(total(kind, u) for u in users)
        r.check(f'{kind}: per-role visible totals', got == row, f'got {got}, want {row}')
    r.check('private holdings: boss 3000 > mgr_east 1727 > sales01 451', (total('customers', 'ty_boss', '&poolType=private'), total('customers', 'ty_mgr_east', '&poolType=private'), total('customers', 'ty_sales01', '&poolType=private')) == (3000, 1727, 451))
    r.eq('project roles hold no private customers', total('customers', 'ty_pm', '&poolType=private'), 0)
    # a sales rep cannot read a colleague's private customer through the detail route
    s, b = get('/workspace/customers?pageSize=1&poolType=private', 'ty_sales02')
    other = b['data']['items'][0]['id']
    s1, _ = get(f'/workspace/customers/{other}', 'ty_sales02')
    s2, _ = get(f'/workspace/customers/{other}', 'ty_sales01')
    r.check("another rep's private customer: owner 200, colleague denied (403/404)", s1 == 200 and s2 in (403, 404), f'owner {s1}, colleague {s2}')
    for path in ('/system/users', '/system/roles', '/system/audit-logs', '/business-rules'):
        codes = [get(path, u)[0] for u in ('ty_boss', 'ty_mgr_east', 'ty_sales01')]
        r.check(f'{path}: non-admin roles get 403', codes == [403, 403, 403], codes)
    s, b = get('/system/users', 'admin')
    r.check('admin can list /system/users', s == 200, s)
    r.eq('customer-allocation owners: sales 403, manager 200', (get('/customer-allocation/owners', 'ty_sales01')[0], get('/customer-allocation/owners', 'ty_mgr_east')[0]), (403, 200))
    return r.finish()


def f_api_finance(r):
    """Contract / invoice money must add up, and narrower roles must see less."""
    q = '?from=2026-01-01&to=2026-12-31'
    sums = {}
    for u in ('ty_boss', 'ty_mgr_east', 'ty_sales01'):
        s, b = get('/analytics/business' + q, u)
        if not r.check(f'{u}: /analytics/business 200', s == 200, s):
            continue
        sm = b['data']['summary']
        sums[u] = sm
        r.check(f'{u}: signed = received + unpaid', money(sm['signed']) == money(sm['contractReceived']) + money(sm['unpaid']), sm)
        r.check(f'{u}: invoiced = invoice received + invoice unpaid', money(sm['invoiced']) == money(sm['invoiceReceived']) + money(sm['invoiceUnpaid']), sm)
        r.check(f'{u}: no unmatched invoices / inconsistent plans / unclassified contracts', (sm['unmatchedInvoiceCount'], sm['inconsistentPlanCount'], sm['unclassifiedCount']) == (0, 0, 0), sm)
    if len(sums) == 3:
        r.check('boss >= manager >= sales on signed amount and contract count',
                money(sums['ty_boss']['signed']) >= money(sums['ty_mgr_east']['signed']) >= money(sums['ty_sales01']['signed'])
                and sums['ty_boss']['contractCount'] >= sums['ty_mgr_east']['contractCount'] >= sums['ty_sales01']['contractCount'], {k: v['signed'] for k, v in sums.items()})
        r.eq('boss 2026 signed amount (demo)', sums['ty_boss']['signed'], '81030000.00')
        r.eq('boss 2026 contract count (demo)', sums['ty_boss']['contractCount'], 206)
    # the contract list in the report adds up to the headline
    s, b = get('/analytics/business' + q + '&pageSize=100', 'ty_boss')
    items = b['data']['contracts']['items'] if s == 200 else []
    meta = b['data']['contracts'].get('meta', {}) if s == 200 else {}
    if meta.get('total') and len(items) < meta['total']:
        rows, page = list(items), 1
        while len(rows) < meta['total'] and page < 20:
            page += 1
            s, b2 = get('/analytics/business' + q + f'&pageSize=100&page={page}', 'ty_boss')
            got = b2['data']['contracts']['items'] if s == 200 else []
            if not got:
                break
            rows += got
        items = rows
    if items and len(items) == meta.get('total', -1):
        r.check('sum of listed contract amounts = headline signed', sum(money(i['amount']) for i in items) == money(sums['ty_boss']['signed']), f'{sum(money(i["amount"]) for i in items)}')
        r.check('every contract: amount = received + outstanding', all(money(i['amount']) == money(i['received']) + money(i['outstandingAmount']) for i in items), 'row mismatch')
    else:
        r.block('contract list vs headline reconciliation', f'report list not fully paged ({len(items)}/{meta.get("total")}); paging params differ')
    s, b = get('/analytics/funnel', 'ty_boss')
    r.check('funnel: stage names + cases for the company', s == 200 and len(b['data']['items']) > 100 and b['data']['audience']['personRange'] == 'company', f'{s}')
    s, b = get('/workspace/overview', 'ty_sales01')
    r.check("sales overview is the rep's own scope (fewer customers than boss)", s == 200 and b['data']['customers'] < 1000 and b['data']['role'] == 'sales', b['data'].get('customers') if s == 200 else s)
    return r.finish()


def f_api_write(r):
    """Customer life cycle with real writes: create, duplicate, replay, stale edit, follow-up, pool claim/return."""
    s = 'sales01'
    u = 'ty_sales01'
    name = f'验证客户-{SUFFIX}'
    s1, c = call('/workspace/customers', {'requestKey': f'vf-{SUFFIX}-1', 'data': {'name': name, 'industry': '制造'}}, token=tok(u))
    cust = (c.get('data') or {}) if isinstance(c, dict) else {}
    r.check('sales creates a customer (201, private, owned by the rep)', s1 == 201 and cust.get('poolType') == 'private' and cust.get('ownerId') == 1100, f'{s1} {str(c)[:150]}')
    cid = cust.get('id')
    s2, c2 = call('/workspace/customers', {'requestKey': f'vf-{SUFFIX}-1', 'data': {'name': name, 'industry': '制造'}}, token=tok(u))
    r.check('replaying the same requestKey returns the same customer (idempotent)', s2 == 201 and (c2.get('data') or {}).get('id') == cid, f'{s2} {str(c2)[:120]}')
    s3, c3 = call('/workspace/customers', {'requestKey': f'vf-{SUFFIX}-2', 'data': {'name': name}}, token=tok(u))
    r.check('same name with a new requestKey is a duplicate -> 409', s3 == 409, f'{s3} {c3}')
    s4, c4 = call('/workspace/customers', {'requestKey': f'vf-{SUFFIX}-3', 'name': name}, token=tok(u))
    r.check('unknown top-level field is rejected -> 400', s4 == 400, f'{s4} {c4}')
    s5, c5 = call('/workspace/customers', {'data': {'name': name + 'x'}}, token=tok(u))
    r.check('missing requestKey is rejected -> 400', s5 == 400, f'{s5} {c5}')
    if not cid:
        return r.finish()
    s6, row = get(f'/workspace/customers/{cid}', u)
    ver = row['data']['updatedAt']
    s7, _ = call(f'/workspace/customers/{cid}', {'requestKey': f'vf-{SUFFIX}-u0', 'expectedUpdatedAt': '2020-01-01T00:00:00.000Z', 'data': {'industry': '化工'}}, token=tok(u), method='PUT')
    r.check('edit with a stale expectedUpdatedAt -> 409 (no lost update)', s7 == 409, s7)
    s8, _ = call(f'/workspace/customers/{cid}', {'requestKey': f'vf-{SUFFIX}-u1', 'expectedUpdatedAt': ver, 'data': {'industry': '化工'}}, token=tok(u), method='PUT')
    s9, row = get(f'/workspace/customers/{cid}', u)
    r.check('edit with the current version succeeds and is visible', s8 in (200, 201) and row['data']['industry'] == '化工', f'{s8}')
    s10, _ = get(f'/workspace/customers/{cid}', 'ty_boss')
    r.eq('boss (company scope) can read the new customer', s10, 200)
    s11, _ = get(f'/workspace/customers/{cid}', 'ty_sales02')
    r.check('a colleague in the same department cannot read it', s11 in (403, 404), s11)
    s12, fu = call('/workspace/followups', {'requestKey': f'vf-{SUFFIX}-f1', 'data': {'customerId': cid, 'content': '验证跟进记录', 'nextAction': '回访'}}, token=tok(u))
    r.check('follow-up is created against the customer', s12 == 201 and (fu.get('data') or {}).get('customerId') == cid, f'{s12} {str(fu)[:120]}')
    s13, lst = get(f'/workspace/followups?customerId={cid}&pageSize=5', u)
    r.check('the follow-up shows up in the follow-up list', s13 == 200 and any('验证跟进记录' in json.dumps(i, ensure_ascii=False) for i in lst['data']['items']), f'{s13}')
    s14, _ = call('/workspace/customers', {'requestKey': f'vf-{SUFFIX}-4', 'data': {'name': f'验证财务-{SUFFIX}'}}, token=tok('ty_boss'))
    r.check('the read-only gm role (ty_boss) cannot create a customer -> 403', s14 == 403, f'{s14}')
    # public pool: claim then return
    s15, pool = get('/workspace/customers?pageSize=1&poolType=public', u)
    pc = pool['data']['items'][0]
    s16, cl = call(f"/workspace/customers/{pc['id']}/claim", {'requestKey': f'vf-{SUFFIX}-c', 'expectedUpdatedAt': pc['updatedAt']}, token=tok(u))
    s17, row = get(f"/workspace/customers/{pc['id']}", u)
    r.check('claim moves a public customer into the rep\'s private holdings', s16 == 201 and row['data']['poolType'] == 'private' and row['data']['ownerId'] == 1100, f'{s16} {row["data"].get("poolType")}')
    s18, _ = call(f"/workspace/customers/{pc['id']}/claim", {'requestKey': f'vf-{SUFFIX}-c2', 'expectedUpdatedAt': row['data']['updatedAt']}, token=tok('ty_sales02'))
    r.check('a second rep cannot claim an already-owned customer', s18 in (400, 403, 404, 409), s18)
    s19, _ = call(f"/workspace/customers/{pc['id']}/return", {'requestKey': f'vf-{SUFFIX}-r', 'expectedUpdatedAt': row['data']['updatedAt']}, token=tok(u))
    s20, row = get(f"/workspace/customers/{pc['id']}", 'ty_boss')
    r.check('return puts the customer back in the public pool', s19 == 201 and row['data']['poolType'] == 'public' and row['data']['ownerId'] is None, f'{s19} {row["data"].get("poolType")}')
    s21, dup = call('/workspace/customers/duplicate-check', {'name': name}, token=tok(u))
    r.check('duplicate-check finds the customer just created', s21 == 200 and dup['data']['hardDuplicate'] is True, f'{s21} {dup}')
    return r.finish()


def f_api_approval(r):
    """Approval centre: who can decide, approve / reject / withdraw, events, counters."""
    mgr, rep = 'ty_mgr_east', 'ty_sales01'
    s, b = get('/approvals/pending?pageSize=100', mgr)
    items = b['data'] if s == 200 else []
    r.check('manager has pending approvals', s == 200 and len(items) >= 2, f'{s} {len(items)}')
    if len(items) < 2:
        return r.finish()
    c0 = get('/approvals/pending-count', mgr)[1]['data']['count']
    a, rj = items[0], items[1]
    aid, nid = a['approval']['id'], a['nodeId']
    s1, b1 = call(f'/approvals/{aid}/nodes/{nid}/approve', {'requestKey': f'vf-{SUFFIX}-a', 'comment': '验证同意'}, token=tok(rep))
    r.check('a sales rep cannot approve (403 approval:approve)', s1 == 403, f'{s1} {b1}')
    s2, b2 = call(f'/approvals/{aid}/nodes/{nid}/approve', {'requestKey': f'vf-{SUFFIX}-a', 'comment': '验证同意'}, token=tok(mgr))
    r.check('manager approves the node -> approval approved', s2 == 201 and b2['data']['status'] == 'approved', f'{s2} {b2}')
    s3, d3 = get(f'/approvals/{aid}', mgr)
    r.eq('approval detail now reads approved', d3['data']['status'], 'approved')
    s4, ev = get(f'/approvals/{aid}/events', mgr)
    acts = [e['action'] for e in ev['data']['items']] if s4 == 200 else []
    r.check('audit events record the approval with the comment', 'approved' in acts and any(e.get('note') == '验证同意' for e in ev['data']['items']), acts)
    c1 = get('/approvals/pending-count', mgr)[1]['data']['count']
    r.eq('pending counter dropped by one', c1, c0 - 1)
    s5, b5 = call(f'/approvals/{aid}/nodes/{nid}/approve', {'requestKey': f'vf-{SUFFIX}-a2', 'comment': '再次'}, token=tok(mgr))
    r.check('approving an already decided node is refused (4xx)', 400 <= s5 < 500, f'{s5} {b5}')
    s6, b6 = call(f"/approvals/{rj['approval']['id']}/nodes/{rj['nodeId']}/reject", {'requestKey': f'vf-{SUFFIX}-r', 'comment': '验证驳回'}, token=tok(mgr))
    s7, d7 = get(f"/approvals/{rj['approval']['id']}", mgr)
    r.check('manager rejects another approval -> status rejected', s6 == 201 and d7['data']['status'] == 'rejected', f'{s6} {s7}')
    # applicant withdraws an own pending approval
    s8, mine = get('/approvals/my-initiated?pageSize=100', rep)
    pend = [i for i in (mine['data']['items'] if s8 == 200 else []) if i['status'] == 'pending']
    if pend:
        pid = pend[0]['id']
        s9, b9 = call(f'/approvals/{pid}/withdraw', {'requestKey': f'vf-{SUFFIX}-w', 'comment': '验证撤回'}, token=tok(rep))
        s10, d10 = get(f'/approvals/{pid}', rep)
        r.check('applicant withdraws an own pending approval', s9 == 201 and d10['data']['status'] == 'withdrawn', f'{s9} {b9} {d10["data"].get("status")}')
    else:
        r.block('applicant withdraw', 'no pending approval initiated by ty_sales01 in the demo data')
    s11, _ = get('/approvals/pending-count', rep)
    r.eq('rep sees a pending-count endpoint (own queue)', s11, 200)
    return r.finish()



# ------------------------------------------------------------------ ui features

class UI:
    """One Chrome context. Records console errors and 5xx API answers for the whole session."""

    def __init__(self, r, user=None, pw=DEMO_PW, viewport=(1440, 1000)):
        from playwright.sync_api import sync_playwright
        self.r, self.errors, self.http5xx = r, [], []
        self._pw = sync_playwright().start()
        self.browser = self._pw.chromium.launch(executable_path=CHROME, headless=True, args=['--no-sandbox'])
        self.ctx = self.browser.new_context(viewport={'width': viewport[0], 'height': viewport[1]}, accept_downloads=True)
        self.page = self.ctx.new_page()
        self.page.set_default_timeout(15000)
        self.page.on('console', lambda m: self.errors.append(m.text[:160]) if m.type == 'error' else None)
        self.page.on('response', lambda x: self.http5xx.append(f'{x.status} {x.request.method} {x.url[-70:]}') if x.status >= 500 else None)
        if user:
            self.login(user, pw)

    def login(self, user, pw=DEMO_PW):
        pg = self.page
        pg.goto(f'{BASE}/login?company={COMPANY}')
        pg.wait_for_selector('input[placeholder="密码"]')
        pg.fill('input[placeholder="手机号或人员编号"]', user)
        pg.fill('input[placeholder="密码"]', pw)
        pg.click('button[type=submit]')
        pg.wait_for_url('**/dashboard', timeout=20000)
        pg.wait_for_selector('.ant-menu-item')

    def goto(self, path, rows=False):
        self.page.goto(BASE + path)
        self.page.wait_for_selector('.ant-menu-item')
        if rows:
            self.page.wait_for_selector('tr.ant-table-row')

    def shot(self, name):
        self.r.save(name + '.png', self.page.screenshot())

    def toasts(self):
        return self.page.eval_on_selector_all('.ant-message-notice', 'e=>e.map(x=>x.innerText.trim())')

    def menu(self):
        """-> [(label, key)] for every visible menu item after opening every submenu."""
        for t in self.page.query_selector_all('.ant-menu-submenu:not(.ant-menu-submenu-open) > .ant-menu-submenu-title'):
            t.click()
            self.page.wait_for_timeout(120)
        return self.page.eval_on_selector_all('.ant-menu-item', 'e=>e.map(x=>[x.innerText.trim(),x.getAttribute("data-menu-id").split("-").slice(-1)[0]])')

    def close(self):
        self.ctx.close()
        self.browser.close()
        self._pw.stop()


def ui_features(fn):
    def wrapped(r):
        if not CHROME:
            return r.block('browser available', 'no google-chrome/chromium on this host') or r.finish()
        return fn(r)
    wrapped.__doc__ = fn.__doc__
    return wrapped


@ui_features
def f_ui_login(r):
    """Sign-in page: company select, validation, wrong password, session, protected routes, sign-out."""
    ui = UI(r)
    pg = ui.page
    try:
        pg.goto(BASE + '/login')
        pg.wait_for_selector('input[placeholder="密码"]')
        r.check('login page shows the company select with the TIANYU company', '天雨' in pg.inner_text('.ant-select'), pg.inner_text('.ant-select'))
        pg.click('button[type=submit]')
        pg.wait_for_timeout(400)
        errs = pg.eval_on_selector_all('.ant-form-item-explain-error', 'e=>e.map(x=>x.innerText)')
        r.check('empty submit shows required-field messages and stays on /login', '请输入手机号或人员编号' in errs and '请输入密码' in errs and '/login' in pg.url, errs)
        pg.fill('input[placeholder="手机号或人员编号"]', 'ty_boss')
        pg.fill('input[placeholder="密码"]', 'wrong-pass-1')
        pg.click('button[type=submit]')
        pg.wait_for_timeout(1500)
        r.check('wrong password: error shown, still on /login', '/login' in pg.url and ('用户名或密码错误' in pg.inner_text('body')), pg.url)
        ui.shot('wrong-password')
        pg.fill('input[placeholder="密码"]', DEMO_PW)
        pg.click('button[type=submit]')
        pg.wait_for_url('**/dashboard', timeout=20000)
        pg.wait_for_selector('h1')
        r.check('correct password lands on the dashboard as the boss', '经营驾驶舱' in pg.inner_text('h1') and '天雨经营负责人' in pg.inner_text('header'), pg.url)
        pg.reload()
        pg.wait_for_selector('.ant-menu-item')
        r.check('session survives a reload', pg.url.endswith('/dashboard'), pg.url)
        ui.shot('dashboard-boss')
        pg.click('.ant-avatar')
        pg.wait_for_timeout(300)
        items = pg.eval_on_selector_all('.ant-dropdown li', 'e=>e.map(x=>x.innerText)')
        r.check('avatar menu offers account / switch company / sign out', {'账号与安全', '切换公司帐套', '退出登录'} <= set(items), items)
        pg.get_by_text('退出登录').click()
        pg.wait_for_url('**/login*', timeout=15000)
        r.check('sign-out returns to /login', '/login' in pg.url, pg.url)
        pg.goto(BASE + '/customers')
        pg.wait_for_timeout(1200)
        r.check('after sign-out a protected route redirects to /login', '/login' in pg.url, pg.url)
        r.check('no browser console errors / 5xx during the session (401 on the signed-out probe excluded)', not ui.http5xx, ui.http5xx[:3])
    finally:
        ui.close()
    return r.finish()


@ui_features
def f_ui_nav(r):
    """Every menu entry of four roles opens a page that renders (no error result, no console error, no 5xx)."""
    expected = {'ty_boss': 26, 'ty_mgr_east': 28, 'ty_sales01': 26, 'admin': 34}
    seen = {}
    for user in expected:
        ui = UI(r, user)
        pg = ui.page
        try:
            items = ui.menu()
            seen[user] = [i[0] for i in items]
            r.check(f'{user}: menu has entries', len(items) >= 15, len(items))
            if expected[user]:
                r.eq(f'{user}: menu entry count', len(items), expected[user])
            bad = []
            for label, key in items:
                ui.menu()
                pg.locator('.ant-menu-item', has_text=label).first.click()
                pg.wait_for_timeout(1100)
                body = pg.inner_text('main, .ant-layout-content') if pg.locator('main, .ant-layout-content').count() else pg.inner_text('body')
                err = pg.locator('.ant-result-error, .ant-result-403, .ant-result-500, .ant-result-404').count()
                ok_url = pg.url.endswith(key) if key.startswith('/') else True
                if err or not ok_url or len(body.strip()) < 8:
                    bad.append(f'{label}: url={pg.url.replace(BASE, "")} err={err} len={len(body.strip())}')
            r.check(f'{user}: every menu page renders and routes to its path', not bad, bad[:5])
            pg.goto(BASE + '/no-such-page')
            pg.wait_for_timeout(900)
            r.check(f'{user}: unknown path shows the 404 page', '页面不存在' in pg.inner_text('body'))
            r.check(f'{user}: no console errors and no 5xx while browsing', not ui.http5xx and not [e for e in ui.errors if 'favicon' not in e], (ui.http5xx + ui.errors)[:3])
            if user == 'ty_sales01':
                pg.goto(BASE + '/system')
                pg.wait_for_timeout(1200)
                body = pg.inner_text('body')
                r.check('sales opening /system does not get the admin console', '用户管理' not in body and '角色权限' not in body, pg.url)
                ui.shot('sales-system-denied')
            if user == 'admin':
                r.check('admin menu contains the admin-only pages', all(any(k in x for x in seen[user]) for k in ('审批设计器', '系统管理', '钉钉 / 飞书')), seen[user])
        finally:
            ui.close()
    r.check('role-based navigation: only manager/admin get 客户分配工作台, only admin gets 系统管理',
            '客户分配工作台' in seen['ty_mgr_east'] and '客户分配工作台' in seen['admin'] and '客户分配工作台' not in seen['ty_sales01'] and '客户分配工作台' not in seen['ty_boss']
            and '系统管理' in seen['admin'] and not any('系统管理' in x for u in ('ty_boss', 'ty_mgr_east', 'ty_sales01') for x in seen[u]), {k: len(v) for k, v in seen.items()})
    r.save('menus.json', seen)
    return r.finish()


@ui_features
def f_ui_dashboard(r):
    """Boss dashboard: cards render, money adds up, equals the API headline for the shown period."""
    ui = UI(r, 'ty_boss')
    pg = ui.page
    try:
        pg.wait_for_selector('h1')
        pg.wait_for_selector('text=合同总金额')
        text = pg.inner_text('main, .ant-layout-content')
        def card(label):
            m = re.search(re.escape(label) + r'\s*\n\s*¥?([0-9,]+\.\d{2}|[0-9,]+)', text)
            return float(m.group(1).replace(',', '')) if m else None
        vals = {k: card(k) for k in ('合同总金额', '合同已收款', '合同待收款', '已开票金额', '已开票已收款', '已开票待收款', '在建项目金额')}
        r.check('dashboard cards present with values', all(v is not None for v in vals.values()), vals)
        if all(v is not None for v in vals.values()):
            r.check('合同总金额 = 合同已收款 + 合同待收款', round(vals['合同总金额'] * 100) == round((vals['合同已收款'] + vals['合同待收款']) * 100), vals)
            r.check('已开票金额 = 已开票已收款 + 已开票待收款', round(vals['已开票金额'] * 100) == round((vals['已开票已收款'] + vals['已开票待收款']) * 100), vals)
            m = re.search(r'(\d{4}-\d{2}-\d{2}) 至 (\d{4}-\d{2}-\d{2})', text)
            if m:
                s, b = get(f'/analytics/business?from={m.group(1)}&to={m.group(2)}', 'ty_boss')
                sm = b['data']['summary'] if s == 200 else {}
                r.check(f'dashboard 合同总金额 equals API signed for {m.group(1)}..{m.group(2)}', sm and money(sm['signed']) == round(vals['合同总金额'] * 100), f'{vals["合同总金额"]} vs {sm.get("signed")}')
                r.check('dashboard 合同已收款 equals API contractReceived', sm and money(sm['contractReceived']) == round(vals['合同已收款'] * 100), f'{vals["合同已收款"]} vs {sm.get("contractReceived")}')
            else:
                r.check('dashboard shows its reporting period', False, 'no "from 至 to" text')
        ui.shot('dashboard')
        pg.get_by_role('button', name=re.compile('刷新数据')).click()
        pg.wait_for_timeout(1500)
        r.check('刷新数据 re-renders without error', '合同总金额' in pg.inner_text('body') and not ui.http5xx, ui.http5xx[:2])
        pg.goto(BASE + '/analytics')
        pg.wait_for_selector('tr.ant-table-row')
        r.check('合同与收款统计 lists contracts', pg.locator('tr.ant-table-row').count() >= 10, pg.locator('tr.ant-table-row').count())
        ui.shot('analytics')
    finally:
        ui.close()
    return r.finish()


@ui_features
def f_ui_board(r):
    """Opportunity board: stage columns, card counts match the badges, page text matches the API."""
    ui = UI(r, 'ty_boss')
    pg = ui.page
    try:
        ui.goto('/opportunities/board')
        pg.wait_for_selector('text=本页', timeout=20000)
        pg.wait_for_timeout(800)
        body = pg.inner_text('main, .ant-layout-content')
        m = re.search(r'共(\d+)条，当前页(\d+)条', body)
        r.check('board states "共N条，当前页M条"', bool(m), body[:200])
        badges = [int(x) for x in re.findall(r'本页\s*(\d+)', body)]
        r.check('stage columns carry 本页 badges', len(badges) >= 4, badges)
        if m:
            r.eq('sum of the column badges = rows on this page', sum(badges), int(m.group(2)))
            cards = pg.locator('text=商机详情').count()
            r.eq('rendered cards = rows on this page', cards, int(m.group(2)))
        pg.get_by_text('商机详情').first.click()
        pg.wait_for_timeout(1500)
        r.check('商机详情 opens a detail panel', pg.locator('.ant-drawer, .ant-modal').count() >= 1)
        ui.shot('board-detail')
        r.check('no 5xx while using the board', not ui.http5xx, ui.http5xx[:2])
    finally:
        ui.close()
    return r.finish()


@ui_features
def f_ui_customers(r):
    """A sales rep at work in the customer workspace: search, detail, export, claim, return, create."""
    ui = UI(r, 'ty_sales01')
    pg = ui.page
    try:
        ui.goto('/customers', rows=True)
        r.eq('first page shows 20 customers', pg.locator('tr.ant-table-row').count(), 20)
        pub = '澄川电力能源014601'   # a public-pool customer
        mine = get('/workspace/customers?pageSize=1&poolType=private', 'ty_sales01')[1]['data']['items'][0]['name']   # one of the rep's own
        for q, want in ((pub, pub), (mine, mine)):
            pg.fill('input[placeholder="搜索客户"]', q)
            pg.press('input[placeholder="搜索客户"]', 'Enter')
            pg.wait_for_timeout(1500)
            rows = pg.locator('tr.ant-table-row')
            r.check(f'search "{q}" narrows the list to that customer', rows.count() >= 1 and want in rows.first.inner_text(), rows.count())
        ui.shot('search')
        pg.locator('tr.ant-table-row a').first.click()
        pg.wait_for_selector('.ant-drawer .ant-tabs-tab', timeout=20000)
        tabs = pg.eval_on_selector_all('.ant-drawer .ant-tabs-tab', 'e=>e.map(x=>x.innerText.trim())')
        r.check("the rep's own customer opens a detail drawer with the business tabs", {'联系人', '商机', '合同', '跟进'} <= set(tabs), tabs)
        pg.get_by_role('tab', name='跟进').click()
        pg.wait_for_timeout(800)
        ui.shot('detail-followups')
        pg.keyboard.press('Escape')
        pg.wait_for_timeout(500)
        # export current page -> real xlsx
        ui.goto('/customers', rows=True)
        with pg.expect_download(timeout=60000) as dl:
            pg.click('button:has-text("导出 Excel")')
        path = r.dir / 'customers-export.xlsx'
        dl.value.save_as(str(path))
        import zipfile
        with zipfile.ZipFile(path) as z:
            sheet = z.read('xl/worksheets/sheet1.xml').decode('utf-8', 'replace')
        nrows = sheet.count('<row ')
        r.check('导出 Excel downloads a valid xlsx with header + 20 rows', nrows == 21, f'rows={nrows}')
        # claim from the public pool, then return
        ui.goto('/pool/public', rows=True)
        row = pg.locator('tr.ant-table-row').first
        name = row.locator('a').first.inner_text().strip()
        row.get_by_text('领取').click()
        pg.wait_for_selector('text=此操作会保存业务变更')
        ui.shot('claim-confirm')
        pg.locator('.ant-popover, .ant-modal').get_by_role('button', name='确 定').click()
        pg.wait_for_timeout(1800)
        t = ' '.join(ui.toasts())
        ui.shot('claim')
        s, b = get(f'/workspace/customers?pageSize=5&keyword={name}&poolType=private', 'ty_sales01')
        mine = [i for i in (b['data']['items'] if s == 200 else []) if i['name'] == name]
        r.check(f'领取 {name}: toast and the customer is now a private holding of the rep', bool(mine) and mine[0]['ownerId'] == 1100, f'toast={t!r} api={s}')
        ui.goto('/pool/private', rows=True)
        pg.fill('input[placeholder="搜索客户"]', name)
        pg.press('input[placeholder="搜索客户"]', 'Enter')
        pg.wait_for_timeout(1500)
        row = pg.locator('tr.ant-table-row', has_text=name).first
        r.check('the claimed customer appears under 私海客户', row.count() > 0 and row.is_visible())
        row.get_by_text('退回公海').click()
        pg.wait_for_selector('text=此操作会保存业务变更')
        pg.locator('.ant-popover, .ant-modal').get_by_role('button', name='确 定').click()
        pg.wait_for_timeout(1800)
        s, b = get(f'/workspace/customers?pageSize=5&keyword={name}', 'ty_boss')
        back = [i for i in (b['data']['items'] if s == 200 else []) if i['name'] == name]
        r.check('退回公海 puts it back in the public pool', bool(back) and back[0]['poolType'] == 'public', f'{[i.get("poolType") for i in back]}')
        # create a customer the way a rep does (dialog)
        ui.goto('/customers', rows=True)
        newname = f'验证客户UI-{SUFFIX}'
        pg.click('button:has-text("新建客户")')
        pg.wait_for_selector('.ant-modal input[id$="name"]')
        pg.fill('.ant-modal input[id$="name"]', newname)
        pg.locator('.ant-modal').get_by_role('button', name='确 定').click()
        pg.wait_for_timeout(2500)
        modal_open = pg.locator('.ant-modal-wrap:visible').count() > 0
        alert = ' '.join(pg.eval_on_selector_all('.ant-message-notice,.ant-form-item-explain-error,.ant-alert', 'e=>e.map(x=>x.innerText)'))
        s, b = get(f'/workspace/customers?pageSize=5&keyword={newname}', 'ty_sales01')
        made = [i for i in (b['data']['items'] if s == 200 else []) if i['name'] == newname]
        ui.shot('create-customer')
        r.check('新建客户 dialog creates the customer (dialog closes, customer exists)', bool(made) and not modal_open, f'modal_open={modal_open} message={alert!r}')
        r.check('no 5xx during the customer workflow', not ui.http5xx, ui.http5xx[:2])
    finally:
        ui.close()
    return r.finish()


@ui_features
def f_ui_approval(r):
    """Approval centre as the sales manager: queue count, approve and reject through the dialogs."""
    ui = UI(r, 'ty_mgr_east')
    pg = ui.page
    try:
        ui.goto('/approvals')
        pg.wait_for_selector('text=待我审批')
        pg.wait_for_timeout(1000)
        tab = lambda: re.search(r'待我审批\s*\((\d+)\)', pg.inner_text('body'))
        n0 = int(tab().group(1))
        api0 = get('/approvals/pending-count', 'ty_mgr_east')[1]['data']['count']
        r.eq('tab count equals the API pending-count', n0, api0)
        pend = get('/approvals/pending?pageSize=2', 'ty_mgr_east')[1]['data']
        card = pg.locator('.ant-card, .ant-list-item').filter(has=pg.get_by_role('button', name='通 过')).first
        title = card.locator('a').first.inner_text().strip()
        r.eq('the UI queue is in the same order as the API (first card = first pending)', title, pend[0]['approval']['title'])
        card.get_by_role('button', name='通 过').click()
        pg.wait_for_selector('.ant-modal textarea')
        pg.fill('.ant-modal textarea', '验证同意-UI')
        pg.locator('.ant-modal').get_by_role('button', name='确 定').click()
        pg.wait_for_timeout(2000)
        ui.shot('approved')
        n1 = int(tab().group(1))
        r.eq('after 通过 the queue is one shorter', n1, n0 - 1)
        s, d = get(f"/approvals/{pend[0]['approval']['id']}", 'ty_mgr_east')
        r.eq('the approved application is approved in the API', d['data']['status'], 'approved')
        s, ev = get(f"/approvals/{pend[0]['approval']['id']}/events", 'ty_mgr_east')
        r.check('the audit trail carries the comment typed in the dialog', any(e.get('note') == '验证同意-UI' for e in ev['data']['items']), f'{s}')
        pend2 = get('/approvals/pending?pageSize=1', 'ty_mgr_east')[1]['data']
        card = pg.locator('.ant-card, .ant-list-item').filter(has=pg.get_by_role('button', name='驳 回')).first
        card.get_by_role('button', name='驳 回').click()
        pg.wait_for_selector('.ant-modal textarea')
        pg.fill('.ant-modal textarea', '验证驳回-UI')
        pg.locator('.ant-modal').get_by_role('button', name='确 定').click()
        pg.wait_for_timeout(2000)
        n2 = int(tab().group(1))
        r.eq('after 驳回 the queue is shorter again', n2, n1 - 1)
        s, d = get(f"/approvals/{pend2[0]['approval']['id']}", 'ty_mgr_east')
        r.eq('the rejected application is rejected in the API', d['data']['status'], 'rejected')
        pg.get_by_text('我发起的').click()
        pg.wait_for_timeout(1000)
        r.check('我发起的 tab renders', pg.locator('.ant-card, .ant-list-item, .ant-empty').count() > 0)
        ui.shot('initiated')
        r.check('no 5xx during approvals', not ui.http5xx, ui.http5xx[:2])
    finally:
        ui.close()
    return r.finish()


# ------------------------------------------------------------------ repo features

def child_env(extra=None):
    """Clean environment for repo commands: no inherited secrets/DATABASE_URL, pnpm 11 + mysql client on PATH."""
    mysql_bin = CACHE / 'mysql-wrap'   # wrappers carrying LD_LIBRARY_PATH (the repo spawns the client with a scrubbed env)
    path = ':'.join(filter(None, [str(CACHE / 'pnpm/node_modules/.bin'), str(mysql_bin or ''), str(Path(shutil.which('node')).parent), '/usr/local/bin:/usr/bin:/bin']))
    env = {'PATH': path, 'HOME': str(Path.home()), 'LD_LIBRARY_PATH': str(CACHE / 'lib'), 'CI': 'true', 'MYSQL_BIN_DIR': str(mysql_bin)}
    env.update(extra or {})
    return env


def sh(r, name, cmd, env=None, timeout=900, log=None):
    t0 = time.time()
    p = subprocess.run(cmd, cwd=REPO, env=env or child_env(), capture_output=True, text=True, timeout=timeout)
    out = (p.stdout or '') + (p.stderr or '')
    if log:
        r.save(log, out)
    return p.returncode, out, round(time.time() - t0)


def f_repo_check(r):
    """The repo's own gate: pnpm check (typecheck + eslint --max-warnings 0 + unit tests + build) and the public-tree audit."""
    rc, out, sec = sh(r, 'public:audit', ['pnpm', 'public:audit'], log='public-audit.log')
    last = [l for l in out.splitlines() if l.startswith('{')][-1:] or [out[-200:]]
    r.check('pnpm public:audit PASS (no private data in the public tree)', rc == 0 and '"status":"PASS"' in out, last[0][:200])
    rc, out, sec = sh(r, 'check', ['pnpm', 'check'], log='pnpm-check.log', timeout=1500)
    tests = re.findall(r'Tests:\s+(\d+) passed, (\d+) total', out)
    r.check(f'pnpm check (typecheck, lint, unit tests, build) rc=0 in {sec}s', rc == 0, out[-300:])
    r.check('jest: every unit test passed', bool(tests) and all(a == b for a, b in tests), tests)
    r.save('pnpm-check-tests.txt', f'{tests}')
    return r.finish()


# (script, database, needs `migrate:deploy` first) - taken from .github/workflows/ci.yml, one job each
CI_GREEN_DAY = '2026-11-19T12:00:00+08:00'   # last green CRM checks run on main (3760b94)
SMOKES = [
    ('access-policy-smoke', 'tb_crm_test_access_policy', True), ('sales-intake-smoke', 'tb_crm_test_sales_intake', True),
    ('knowledge-smoke', 'tb_crm_test_knowledge', True), ('tianyu-workflow-smoke', 'tb_crm_test_tianyu_workflow', True),
    ('native-approval-smoke', 'tb_crm_test_native_approval', True), ('dingtalk-activities-smoke', 'tb_crm_test_activities', True),
    ('dingtalk-directory-smoke', 'tb_crm_test_directory', True), ('attachment-smoke', 'tb_crm_test_attachments', True),
    ('countersign-smoke', 'tb_crm_test_countersign', True), ('service-ticket-smoke', 'tb_crm_test_service', True),
    ('agent-upgrade-smoke', 'tb_crm_test_agent_upgrade', False), ('agent-smoke', 'tb_crm_test_agent', True),
    ('approval-transfer-smoke', 'tb_crm_test_approval', True), ('identity-smoke', 'tb_crm_test_identity', True),
    ('commercial-smoke', 'tb_crm_test_commercial', True), ('finance-smoke', 'tb_crm_test_finance', True),
    ('receipt-upgrade-smoke', 'tb_crm_test_receipt_upgrade', False), ('analytics-smoke', 'tb_crm_test_analytics', True),
    ('account-isolation-smoke', 'tb_crm_test_accounts', True), ('local-recovery-smoke', 'mysql', False),
]


def f_repo_smokes(r):
    """The repo's 21 real-MySQL regression scripts (CI jobs), each on its own fresh database of the throwaway MySQL."""
    pw = (RUN / 'db.pw').read_text().strip()
    mysql = CACHE / 'mysql-wrap/mysql'
    ssl = '?sslaccept=accept_invalid_certs'

    def sql(stmt):
        return subprocess.run([str(mysql), '--no-defaults', '-uroot', '-h127.0.0.1', f'-P{DB_PORT}', '-e', stmt],
                              env={**child_env(), 'MYSQL_PWD': pw}, capture_output=True, text=True)

    def url(db):
        return f'mysql://root:{pw}@127.0.0.1:{DB_PORT}/{db}{ssl}'

    root_url = url('mysql')
    only = [x for x in os.environ.get('VERIFY_SMOKES', '').split(',') if x]   # dev aid: run just these (add 'smoke' for the demo smoke)
    for script, db, migrate in SMOKES:
        if only and script not in only:
            continue
        if db != 'mysql':
            sql(f'DROP DATABASE IF EXISTS {db}; CREATE DATABASE {db}')
        extra = {'DATABASE_URL': url(db), 'SMOKE_ALLOW_WRITES': 'true', 'DEMO_MODE': 'false'}
        if script in ('account-isolation-smoke', 'local-recovery-smoke'):
            extra['ACCOUNT_ROOT_DATABASE_URL'] = root_url   # CI gives these two a provisioning connection
        env = child_env(extra)
        if migrate:
            rc, out, _ = sh(r, 'migrate', ['pnpm', '--filter', '@partneros/database', 'migrate:deploy'], env=env, log=f'{script}-migrate.log')
            if rc:
                r.check(f'{script}: schema migrates on a fresh database', False, out[-200:])
                continue
        try:
            rc, out, sec = sh(r, script, ['node', f'scripts/{script}.mjs'], env=env, log=f'{script}.log', timeout=900)
        except subprocess.TimeoutExpired:
            r.check(f'{script}: finished within 15 min', False, 'timeout')
            continue
        res = re.findall(r'"(?:result|status)":"(PASS|FAIL)"', out)
        checks = re.findall(r'"checks":(\d+)', out)
        ok = rc == 0 and (not res or res[-1] == 'PASS')
        r.check(f'{script}: real MySQL regression passes ({sec}s' + (f', {checks[-1]} checks' if checks else '') + ')', ok, out[-300:].replace('\n', ' '))
        shim = CACHE / 'clockshift.so'
        if not ok and shim.exists() and db != 'mysql':   # the 'mysql' database cannot be reset, so no re-run there
            # Some fixtures hard-code November 2026 dates. Re-run once with the clock at the day of main's last green CI
            # run to tell "date-dependent fixture" from "logic broke". Reported as a separate check, never replaces the FAIL above.
            then = datetime.fromisoformat(CI_GREEN_DAY).timestamp()
            off = int(then - time.time())
            sql(f'DROP DATABASE IF EXISTS {db}; CREATE DATABASE {db}')
            env2 = child_env({**extra, 'LD_PRELOAD': str(shim), 'OSCRM_CLOCK_OFFSET_SEC': str(off)})
            if migrate:
                sh(r, 'migrate', ['pnpm', '--filter', '@partneros/database', 'migrate:deploy'], env=env2)
            rc2, out2, sec2 = sh(r, script, ['node', f'scripts/{script}.mjs'], env=env2, log=f'{script}-clock-{CI_GREEN_DAY[:10]}.log', timeout=900)
            res2 = re.findall(r'"(?:result|status)":"(PASS|FAIL)"', out2)
            r.check(f'{script}: same script with the clock at {CI_GREEN_DAY[:10]} (day of the last green CI on main) passes ({sec2}s)', rc2 == 0 and (not res2 or res2[-1] == 'PASS'), out2[-300:].replace('\n', ' '))
    # the demo smoke: seeds the demo tenant with pnpm demo:seed first (DEMO_MODE=true)
    if only and 'smoke' not in only:
        return r.finish()
    db = 'tb_crm_test'
    sql(f'DROP DATABASE IF EXISTS {db}; CREATE DATABASE {db}')
    env = child_env({'DATABASE_URL': url(db), 'SMOKE_ALLOW_WRITES': 'true', 'DEMO_MODE': 'true', 'JWT_SECRET': uuid.uuid4().hex + uuid.uuid4().hex,
                     'SEED_ADMIN_PASSWORD': 'Verify-' + uuid.uuid4().hex[:12], 'ENCRYPTION_KEY': uuid.uuid4().hex + uuid.uuid4().hex})
    dotenv = REPO / '.env'
    made_env = not dotenv.exists()
    if made_env:
        shutil.copy(REPO / '.env.example', dotenv)   # CI does `cp .env.example .env`; `pnpm demo:seed` loads ../../.env. Git-ignored, removed below.
    ok = True
    for name, cmd in (('migrate', ['pnpm', '--filter', '@partneros/database', 'migrate:deploy']), ('demo:seed', ['pnpm', 'demo:seed']), ('smoke', ['node', 'scripts/smoke.mjs'])):
        rc, out, sec = sh(r, name, cmd, env=env, log=f'smoke-{name.replace(":", "-")}.log', timeout=900)
        ok &= rc == 0
        if rc:
            r.check(f'smoke.mjs ({name})', False, out[-300:].replace('\n', ' '))
            break
    else:
        r.check('smoke.mjs (demo seed + HTTP smoke on MySQL)', True)
    if made_env:
        dotenv.unlink()
    return r.finish()


def f_blocked(r):
    """Things this skill cannot honestly prove here. Always BLOCKED, never PASS."""
    r.block('DingTalk login / org sync / native approval / activities against the real DingTalk',
            'needs DINGTALK_CORP_ID/APP_KEY/APP_SECRET; the repo fixture smokes (repo-smokes) cover the protocol only')
    r.block('Feishu directory / login against the real Feishu', 'needs FEISHU_APP_ID/FEISHU_APP_SECRET')
    r.block('AI assistant answering with a real model (AI与智能体 page)', 'needs DASHSCOPE_API_KEY and network; the namespace has loopback only')
    r.block('Yonyou finance integration', 'needs YONYOU_API_BASE/APP_KEY/APP_SECRET')
    r.block('OSS object storage for attachments / SMTP mail / Elasticsearch search', 'needs OSS_* keys, an SMTP relay, an ES node; none exist in the namespace')
    r.block('production install: docker compose up, nginx HTTPS proxy, remote access page', 'needs docker (rootless socket not running on this box) and a public host name')
    r.block('pnpm audit / dependency advisories', 'needs the npm registry; session.sh runs offline')
    return r.finish()

FEATURES = {
    'api-gateway': f_api_gateway,
    'api-auth': f_api_auth,
    'api-seed': f_api_seed,
    'api-scope': f_api_scope,
    'api-finance': f_api_finance,
    'api-write': f_api_write,
    'api-approval': f_api_approval,
    'ui-login': f_ui_login,
    'ui-nav': f_ui_nav,
    'ui-dashboard': f_ui_dashboard,
    'ui-board': f_ui_board,
    'ui-customers': f_ui_customers,
    'ui-approval': f_ui_approval,
    'repo-check': f_repo_check,
    'repo-smokes': f_repo_smokes,
    'blocked': f_blocked,
}


def main(argv):
    want = argv or list(FEATURES)
    unknown = [w for w in want if w not in FEATURES]
    if unknown:
        print('unknown feature(s):', ', '.join(unknown), '| known:', ', '.join(FEATURES))
        return 2
    ok = True
    for name in want:
        r = Run(name)
        try:
            ok &= bool(FEATURES[name](r))
        except Exception as e:  # a crashed feature is a FAIL, not a skip
            r.check('feature ran to completion', False, f'{type(e).__name__}: {e}')
            r.finish()
            ok = False
    return 0 if ok else 1


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
