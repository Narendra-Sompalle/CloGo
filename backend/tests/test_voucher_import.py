import json

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app import models as m
from app.core.config import settings
from app.database.session import get_db
from app.main import app
from app.services import coins, level_rewards
from app.services.auth import get_current_user


IMPORT = '/api/v1/coins/admin/vouchers/import'


def upload(client, vouchers):
    data = json.dumps({'schema_version': 1, 'vouchers': vouchers})
    return client.post(IMPORT, files={'file': ('vouchers.json', data, 'application/json')})


@pytest.fixture
def voucher_admin(db_factory, monkeypatch):
    with db_factory() as db:
        admin = m.CloudpathUser(email='voucher-admin@example.test', is_admin=True, password_hash='unused')
        db.add(admin)
        db.commit()

    def test_db():
        with db_factory() as db:
            yield db

    monkeypatch.setattr(settings, 'public_writes_enabled', True)
    monkeypatch.setitem(app.dependency_overrides, get_db, test_db)
    return TestClient(app), admin


def test_imported_vouchers_are_available_and_existing_codes_are_never_reused(voucher_admin, db_factory, monkeypatch):
    client, admin = voucher_admin
    monkeypatch.setitem(app.dependency_overrides, get_current_user, lambda: admin)
    with db_factory() as db:
        db.add(m.RewardSetting(key='default_expiry_days', value=15, updated_by=admin.id))
        db.add(m.RewardVoucher(
            merchant_name='Historic Store', code='OLD-42', code_fingerprint=level_rewards.code_fingerprint('OLD-42'),
            expiry_days=8, status='retired',
        ))
        db.commit()

    batch = [
        {'merchant_name': ' Coffee Store ', 'code': ' COFFEE-1 '},
        {'merchant_name': 'Book Store', 'code': 'BOOK-2', 'expiry_days': 30},
        {'merchant_name': 'Another Store', 'code': 'old- 42', 'expiry_days': 50},
    ]
    response = upload(client, batch)
    assert response.status_code == 200, response.text
    assert response.json() == {'added': 2, 'skipped': 1}
    assert upload(client, batch).json() == {'added': 0, 'skipped': 3}
    stock_url = '/api/v1/coins/admin/vouchers?status=available&limit=1'
    first = client.get(stock_url).json()
    second = client.get(f"{stock_url}&offset={first['next_offset']}").json()
    assert {row['code']: row['expiry_days'] for row in first['items'] + second['items']} == {
        'COFFEE-1': 15, 'BOOK-2': 30,
    }

    with db_factory() as db:
        retired = db.scalar(select(m.RewardVoucher).where(m.RewardVoucher.code == 'OLD-42'))
        assert retired.status == 'retired' and retired.merchant_name == 'Historic Store'
        audits = db.scalars(select(m.RewardAudit).where(m.RewardAudit.action == 'voucher_added')).all()
        assert len(audits) == 2
        assert all(row.admin_id == admin.id and row.details['source'] == 'json_import' for row in audits)
        assert all('code' not in row.details for row in audits)
        learner = m.Learner(display_name='Test learner')
        db.add(learner)
        db.flush()
        wallet = coins.ensure_wallet(db, learner.id)
        coins.entry(db, wallet, 'learning', 'imported-voucher-level-eight', balance=3500, earned=3500)
        db.commit()
        reward = db.scalar(select(m.LevelReward).where(m.LevelReward.learner_id == learner.id))
        assert reward.outcome == 'voucher'
        assert reward.voucher_code in {'COFFEE-1', 'BOOK-2'}
        assert db.get(m.RewardVoucher, reward.voucher_id).status == 'assigned'


def test_invalid_voucher_rows_leave_the_whole_batch_unsaved(voucher_admin, db_factory, monkeypatch):
    client, admin = voucher_admin
    monkeypatch.setitem(app.dependency_overrides, get_current_user, lambda: admin)
    first = {'merchant_name': 'Store', 'code': 'PRIVATE-01'}
    for row, field in [
        ({'merchant_name': 'Store', 'code': 'PRIVATE-02', 'expiry_days': True}, 'expiry_days'),
        ({'merchant_name': 'Other Store', 'code': 'private- 01'}, 'code'),
    ]:
        response = upload(client, [first, row])
        assert response.status_code == 422
        assert f'vouchers.1.{field}' in response.json()['error']['details']
        assert 'PRIVATE-01' not in response.text
    malformed = client.post(IMPORT, files={'file': ('broken.json', '{', 'application/json')})
    assert malformed.status_code == 422
    with db_factory() as db:
        assert db.scalar(select(m.RewardVoucher)) is None
        assert db.scalar(select(m.RewardAudit)) is None


def test_import_requires_administrator_access(voucher_admin, monkeypatch):
    client, _ = voucher_admin
    vouchers = [{'merchant_name': 'Store', 'code': 'UNUSED'}]
    assert upload(client, vouchers).status_code == 401
    monkeypatch.setitem(app.dependency_overrides, get_current_user, lambda: m.CloudpathUser(is_admin=False))
    assert upload(client, vouchers).status_code == 403
