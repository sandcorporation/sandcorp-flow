# api-e2e 의 기동 프로세스(`manage.py shell < boot.py`). migrate·시드·시드 대역·API 서버를 Django 를 한 번만 부른 이
# 프로세스에서 시작한다 — manage.py 를 따로 띄우면 프로세스마다 Django 를 다시 불러 몇 초씩 버리고(#648), 대역들이
# 동시에 뜨며 API 서버의 기동과 CPU 를 다퉜다(#686).
import os
import signal
import subprocess
import sys
import threading

from django.core.management import call_command

call_command('migrate', interactive=False)
call_command('seed_e2e_operator', token_file='/e2e-shared/operator_token')
call_command('seed_e2e_member', token_file='/e2e-shared/member_token')

# 시드 대역: 파일에 떨어지는 요청을 기다린다(#41·#56·#65). 시험이 도는 내내 산다.
STAND_INS = [
    {'sub': 'm_E2EINVITEE0000000000000001', 'name': 'E2E 초대받은 사람', 'email': 'e2e-invitee@example.com',
     'accept_invite_from': '/e2e-shared/invite_token', 'token_file': '/e2e-shared/invitee_token'},
    {'sub': 'm_E2EOWNERINV000000000000001', 'name': 'E2E 주인 초대받은 사람', 'email': 'e2e-owner-invitee@example.com',
     'accept_invite_from': '/e2e-shared/owner_invite_token', 'token_file': '/dev/null'},
    {'token_file': '/dev/null', 'issue_tickets_to': '/e2e-shared/onboarding_ticket'},
    {'token_file': '/dev/null', 'serve_tenants_from': '/e2e-shared/tenant_requests'},
]
for options in STAND_INS:
    threading.Thread(target=call_command, args=('seed_e2e_member',), kwargs=options, daemon=True).start()

server = subprocess.Popen([
    'uvicorn', os.environ.get('E2E_ASGI_APP') or 'config.asgi:application', '--lifespan', 'off',
    '--host', '0.0.0.0', '--port', '8000', '--workers', os.environ.get('E2E_API_WORKERS') or '2',
])
signal.signal(signal.SIGTERM, lambda *_: server.terminate())
sys.exit(server.wait())
