# api-e2e 기동 준비. 한 Django 프로세스에서 migrate 와 시드를 차례로 돌린다 —
# manage.py 를 세 번 띄우면 프로세스마다 Django 를 다시 불러 몇 초씩 버린다(#648).
from django.core.management import call_command

call_command('migrate', interactive=False)
call_command('seed_e2e_operator', token_file='/e2e-shared/operator_token')
call_command('seed_e2e_member', token_file='/e2e-shared/member_token')
