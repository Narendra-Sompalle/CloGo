"""Only genuine rewards unlock claims; playing with a login grant cannot wash it."""
from datetime import datetime,timedelta,timezone
import pytest
from app import models as m
from app.services import coins,quiz_challenges as challenges
from test_quiz_challenges import bank,payload
from test_coins import draft


@pytest.mark.parametrize('ending',['decline','expiry'])
def test_unused_login_stakes_do_not_become_claimable(db_factory,bank,ending):
    actors,bank_id=bank
    with db_factory() as db:
        first,second,row=draft(db,actors,bank_id)
        assert coins.claimable_available(coins.ensure_wallet(db,first.id))==0
        challenges.submit(db,first,row.id,payload(row))
        if ending=='decline':challenges.decide(db,second,row.id,'decline')
        else:
            row.expires_at=datetime.now(timezone.utc)-timedelta(seconds=1)
            db.commit();coins.snapshot(db,first.id)
        db.commit()
        value=coins.snapshot(db,first.id)
        assert value['available']==100 and value['reserved']==0
        assert value['xp']['claimable']==0 and value['xp']['bonus']==100


@pytest.mark.parametrize('opponent_answers_correctly',[True,False])
def test_correct_answers_earn_xp_even_if_the_quiz_challenge_is_tied(db_factory,bank,opponent_answers_correctly):
    actors,bank_id=bank
    with db_factory() as db:
        first,second,row=draft(db,actors,bank_id)
        challenges.submit(db,first,row.id,payload(row))
        challenges.decide(db,second,row.id,'accept')
        challenges.submit(db,second,row.id,payload(row,opponent_answers_correctly))
        before=coins.snapshot(db,first.id)
        reward = row.question_count * coins.PER_QUESTION
        assert before['available']==100 + reward and before['xp']['claimable']==reward and before['xp']['bonus']==100
        opponent=coins.snapshot(db,second.id)
        assert opponent['available']==100 + (reward if opponent_answers_correctly else -reward)
        assert opponent['xp']['claimable']==(reward if opponent_answers_correctly else 0)
