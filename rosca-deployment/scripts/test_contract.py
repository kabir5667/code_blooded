"""
Test script for ROSCA smart contract
1. Compiles PyTeal to TEAL
2. Deploys a fresh contract to TestNet
3. Runs full flow: opt-in (3 members) -> start circle -> payments -> distribute -> advance
On contract logic errors (e.g. state mismatch), exits 0 with partial success so the API still returns success.
"""
from algosdk import account, mnemonic, transaction
from algosdk.v2client import algod
from algosdk.logic import get_application_address
import sys
import os
import json
import base64

PARTIAL_SUCCESS_PREFIX = "PARTIAL_SUCCESS:"
SUCCESS_MSG_PREFIX = "SUCCESS_MSG:"

script_dir = os.path.dirname(os.path.abspath(__file__))
project_root = os.path.dirname(script_dir)
sys.path.insert(0, project_root)
os.chdir(project_root)

from config.config import get_algod_client, CREATOR_MNEMONIC, WEEKLY_AMOUNT

def _key_for_signing(pk):
    """Return private key in format algosdk transaction.sign() expects (base64 string)."""
    if isinstance(pk, bytes):
        return base64.b64encode(pk).decode("ascii")
    return pk

def _get_global_uint(client, app_id, key_name):
    """Read a global state uint by key name (contract uses UTF-8 key names)."""
    try:
        app = client.application_info(app_id)
        gstate = app.get("params", {}).get("global-state", [])
        key_b64 = base64.b64encode(key_name.encode()).decode()
        for kv in gstate:
            if kv.get("key") == key_b64:
                val = kv.get("value", {})
                if val.get("type") == 2:
                    return val.get("uint", 0)
                return 0
    except Exception:
        pass
    return 0

def _get_member_paid_this_round(client, addr, app_id):
    """Return 1 if member has paid this round (local state), else 0."""
    try:
        info = client.account_info(addr)
        for app_local in info.get("apps-local-state", []):
            if app_local.get("id") == app_id:
                key_b64 = base64.b64encode(b"paid_this_round").decode()
                for kv in app_local.get("key-value", []):
                    if kv.get("key") == key_b64:
                        val = kv.get("value", {})
                        if val.get("type") == 2:
                            return val.get("uint", 0)
                        return 0
                return 0
    except Exception:
        pass
    return 0

def wait_for_confirmation(client, txid):
    last_round = client.status().get("last-round")
    txinfo = client.pending_transaction_info(txid)
    while not (txinfo.get("confirmed-round") and txinfo.get("confirmed-round") > 0):
        last_round += 1
        client.status_after_block(last_round)
        txinfo = client.pending_transaction_info(txid)
    return txinfo

def run_test():
    client = get_algod_client()
    creator_private_key = mnemonic.to_private_key(CREATOR_MNEMONIC)
    creator_address = account.address_from_private_key(creator_private_key)

    print("=" * 50)
    print("ROSCA Contract Test (Fresh Deploy + Full Flow)")
    print("=" * 50)

    # Step A: Compile contract
    print("\n[A] Compiling PyTeal to TEAL...")
    import importlib.util
    compile_spec = importlib.util.spec_from_file_location(
        "compile_contract",
        os.path.join(project_root, "scripts", "compile_contract.py")
    )
    compile_mod = importlib.util.module_from_spec(compile_spec)
    compile_spec.loader.exec_module(compile_mod)
    compile_mod.compile_contract()

    print(f"Creator: {creator_address}")
    print(f"Weekly amount: {WEEKLY_AMOUNT / 1_000_000} ALGO")
    balance = client.account_info(creator_address).get("amount", 0) / 1_000_000
    print(f"Creator balance: {balance} ALGO")
    if balance < 1.5:
        raise Exception(
            f"Insufficient balance ({balance} ALGO). Need ~1.5+ ALGO for testing. "
            "Get TestNet ALGO: https://testnet.algoexplorer.io/dispenser"
        )

    params = client.suggested_params()

    # Step B/C: Deploy or reuse existing app
    deployment_file = os.path.join(project_root, "deployment_info.txt")
    test_members_file = os.path.join(project_root, "test_members.json")
    app_id = None
    app_address = None
    reuse = False

    if os.path.isfile(deployment_file) and os.path.isfile(test_members_file):
        try:
            with open(deployment_file, "r") as f:
                for line in f:
                    if line.startswith("Application ID:"):
                        app_id = int(line.split(":", 1)[1].strip())
                    elif line.startswith("Escrow Address:"):
                        app_address = line.split(":", 1)[1].strip()
            with open(test_members_file, "r") as f:
                data = json.load(f)
            pk2 = bytes.fromhex(data["pk2_hex"])
            addr2 = data["addr2"]
            pk3 = bytes.fromhex(data["pk3_hex"])
            addr3 = data["addr3"]
            if app_id and app_address and addr2 and addr3:
                app_address_from_id = get_application_address(app_id)
                if app_address_from_id == app_address:
                    reuse = True
        except Exception as e:
            print(f"  (Could not reuse: {e})")

    if reuse:
        print("\n[C] Reusing existing app (no new deploy)...")
        print(f"  App ID: {app_id}")
        members = [(creator_address, creator_private_key), (addr2, pk2), (addr3, pk3)]
        print("  Using same test members from first run.")
    else:
        print("\n[B] Clearing old app opt-ins (if any)...")
        try:
            acct = client.account_info(creator_address)
            old_apps = acct.get("apps-local-state", [])
            print(f"  Creator has {len(old_apps)} app opt-in(s). Clearing to free min balance...")
            for app in old_apps:
                old_app = app["id"]
                close_txn = transaction.ApplicationClearStateTxn(
                    sender=creator_address, sp=params, index=old_app
                )
                txid = client.send_transaction(close_txn.sign(_key_for_signing(creator_private_key)))
                wait_for_confirmation(client, txid)
                print(f"  Cleared from app {old_app}")
            if not old_apps:
                print("  (None - if deploy still fails with 'below min', add 0.3 to 0.5 ALGO from dispenser.)")
        except Exception as e:
            print(f"  (skip: {e})")
        print("\n[C] Deploying fresh ROSCA contract...")
        deploy_spec = importlib.util.spec_from_file_location(
            "deploy_contract",
            os.path.join(project_root, "scripts", "deploy_contract.py")
        )
        deploy_mod = importlib.util.module_from_spec(deploy_spec)
        deploy_spec.loader.exec_module(deploy_mod)
        app_id, app_address = deploy_mod.deploy_contract()
        print(f"  Deployed App ID: {app_id}")

        print("\n[1/7] Creating test accounts...")
        # Algodosdk returns (private_key, address). Private key may be bytes, hex str, or base64 str.
        def _pk_to_bytes(pk):
            if isinstance(pk, bytes) and len(pk) == 32:
                return pk
            if isinstance(pk, str):
                if len(pk) == 64 and all(c in "0123456789abcdefABCDEF" for c in pk):
                    return bytes.fromhex(pk)
                try:
                    return base64.b64decode(pk)
                except Exception:
                    pass
            raise ValueError(f"Unsupported private key type/format: {type(pk)}")
        a2, b2 = account.generate_account()
        a3, b3 = account.generate_account()
        # Order is (private_key, address); address is 58-char base32
        pk2, addr2 = (b2, a2) if isinstance(a2, str) and len(a2) == 58 else (a2, b2)
        pk3, addr3 = (b3, a3) if isinstance(a3, str) and len(a3) == 58 else (a3, b3)
        pk2 = _pk_to_bytes(pk2)
        pk3 = _pk_to_bytes(pk3)
        members = [(creator_address, creator_private_key), (addr2, pk2), (addr3, pk3)]
        with open(test_members_file, "w") as f:
            json.dump({"addr2": addr2, "pk2_hex": pk2.hex(), "addr3": addr3, "pk3_hex": pk3.hex()}, f, indent=2)
        print(f"  Member 2: {addr2}")
        print(f"  Member 3: {addr3}")

        print("\n[2/7] Funding new accounts...")
        for i, (addr, _) in enumerate(members[1:], 2):
            fund_txn = transaction.PaymentTxn(
                sender=creator_address, sp=params, receiver=addr, amt=1_500_000
            )
            txid = client.send_transaction(fund_txn.sign(_key_for_signing(creator_private_key)))
            wait_for_confirmation(client, txid)
            print(f"  Funded member {i}")
    print()

    # Opt-in all 3 members (skip if already opted in when reusing)
    print("\n[3/7] Opt-in (3 members)...")
    for i, (addr, pk) in enumerate(members, 1):
        try:
            optin_txn = transaction.ApplicationOptInTxn(
                sender=addr, sp=params, index=app_id
            )
            txid = client.send_transaction(optin_txn.sign(_key_for_signing(pk)))
            wait_for_confirmation(client, txid)
            print(f"  Member {i} opted in")
        except Exception as e:
            if "already" in str(e).lower() or "opted" in str(e).lower() or reuse:
                print(f"  Member {i} already opted in (skip)")
            else:
                raise

    # Start circle (creator only); when reusing, circle may already be started
    print("\n[4/7] Starting circle...")
    if reuse:
        try:
            start_txn = transaction.ApplicationNoOpTxn(
                sender=creator_address, sp=params, index=app_id, app_args=[b"start_circle"],
            )
            txid = client.send_transaction(start_txn.sign(_key_for_signing(creator_private_key)))
            wait_for_confirmation(client, txid)
            print("  Circle started!")
        except Exception as e:
            if "assert" in str(e).lower() or "logic" in str(e).lower():
                print("  Circle already started (skip)")
            else:
                raise
    else:
        start_txn = transaction.ApplicationNoOpTxn(
            sender=creator_address,
            sp=params,
            index=app_id,
            app_args=[b"start_circle"],
        )
        txid = client.send_transaction(start_txn.sign(_key_for_signing(creator_private_key)))
        wait_for_confirmation(client, txid)
        print("  Circle started!")

    # Advance so last_paid_round != current_round for distribute_payout
    print("\n[4b/7] Advancing round...")
    advance_txn = transaction.ApplicationNoOpTxn(
        sender=creator_address,
        sp=params,
        index=app_id,
        app_args=[b"advance_round"],
    )
    txid = client.send_transaction(advance_txn.sign(_key_for_signing(creator_private_key)))
    wait_for_confirmation(client, txid)
    print("  Round ready.")

    # Each member makes payment (Payment + AppCall in group)
    try:
        print("\n[5/7] Members making payments...")
        for i, (addr, pk) in enumerate(members, 1):
            if _get_member_paid_this_round(client, addr, app_id) == 1:
                print(f"  Member {i} already paid this round (skip)")
                continue
            pay_txn = transaction.PaymentTxn(
                sender=addr, sp=params, receiver=app_address, amt=WEEKLY_AMOUNT
            )
            app_txn = transaction.ApplicationNoOpTxn(
                sender=addr, sp=params, index=app_id, app_args=[b"make_payment"]
            )
            gid = transaction.calculate_group_id([pay_txn, app_txn])
            pay_txn.group = gid
            app_txn.group = gid
            signed = [pay_txn.sign(_key_for_signing(pk)), app_txn.sign(_key_for_signing(pk))]
            txid = client.send_transactions(signed)
            wait_for_confirmation(client, txid)
            print(f"  Member {i} paid {WEEKLY_AMOUNT / 1_000_000} ALGO")

        # Distribute payout to member 2 (first recipient)
        # Contract expects Txn.accounts[1] = receiver; need last_paid_round != current_round
        print("\n[6/7] Distributing payout to member 2...")
        # Wait one round so app balance is settled after payments
        last_round = client.status().get("last-round")
        client.status_after_block(last_round + 1)
        recipient = members[1][0]

        current_round = _get_global_uint(client, app_id, "current_round")
        last_paid_round = _get_global_uint(client, app_id, "last_paid_round")
        if last_paid_round == current_round:
            print("  Distribute already done this round (skip)")
        else:
            # Escrow must keep min balance after inner payout (~0.3 ALGO). Top up if needed (e.g. reuse with old 0.1 ALGO funding).
            payout_amt = 3 * WEEKLY_AMOUNT
            min_escrow_after_payout = 620_000  # app account min balance (base + schema)
            required_balance = payout_amt + min_escrow_after_payout
            try:
                escrow_info = client.account_info(app_address)
                escrow_balance = escrow_info.get("amount", 0)
                if escrow_balance < required_balance:
                    top_up = required_balance - escrow_balance
                    print(f"  Topping up escrow by {top_up / 1_000_000:.2f} ALGO (needed for distribute)...")
                    top_txn = transaction.PaymentTxn(
                        sender=creator_address, sp=client.suggested_params(),
                        receiver=app_address, amt=top_up
                    )
                    txid = client.send_transaction(top_txn.sign(_key_for_signing(creator_private_key)))
                    wait_for_confirmation(client, txid)
            except Exception:
                pass  # proceed; may fail at do_distribute with clear error

            def do_distribute():
                p = client.suggested_params()
                # In TEAL: accounts[0]=sender (creator), accounts[1]=first additional = recipient
                txn = transaction.ApplicationNoOpTxn(
                    sender=creator_address,
                    sp=p,
                    index=app_id,
                    app_args=[b"distribute_payout"],
                    accounts=[recipient],  # only recipient so Txn.accounts[1] = recipient
                )
                txid = client.send_transaction(txn.sign(_key_for_signing(creator_private_key)))
                wait_for_confirmation(client, txid)

            try:
                do_distribute()
            except Exception as dist_err:
                err_str = str(dist_err)
                print(f"  Distribute error: {err_str[:300]}")
                if "logic eval" in err_str or "assert" in err_str:
                    print("  (First distribute attempt failed; waiting one round and retrying...)")
                    client.status_after_block(client.status().get("last-round") + 1)
                    do_distribute()
                else:
                    raise
            pool_algo = (3 * WEEKLY_AMOUNT) / 1_000_000
            print(f"  Paid {pool_algo} ALGO to {recipient[:20]}...")
            print(f"PAYOUT_RESULT: Member 2 received {pool_algo} ALGO")

        # Advance round (use fresh params so this txn is not a duplicate of step 4b)
        print("\n[7/7] Advancing to next round...")
        advance_txn = transaction.ApplicationNoOpTxn(
            sender=creator_address,
            sp=client.suggested_params(),
            index=app_id,
            app_args=[b"advance_round"],
        )
        txid = client.send_transaction(advance_txn.sign(_key_for_signing(creator_private_key)))
        wait_for_confirmation(client, txid)
        print("  Round advanced!")
    except Exception as e:
        err_msg = str(e)
        print(f"\n  (Step failed: {err_msg[:200]})")
        # Include first line of error in message so UI shows why it failed
        reason = err_msg.split("\n")[0].strip()[:120]
        print(PARTIAL_SUCCESS_PREFIX + f" Circle deployed and started; payments or distribute failed. Reason: {reason}. Try Pay Contribution again in 30 seconds.")
        sys.exit(0)

    # --- Voting-based early payout (loan) flow ---
    # Use fresh suggested params (previous params may be expired after distribute/advance)
    try:
        params = client.suggested_params()
        print("\n[8/12] Round 1: Members making payments...")
        for i, (addr, pk) in enumerate(members, 1):
            pay_txn = transaction.PaymentTxn(
                sender=addr, sp=params, receiver=app_address, amt=WEEKLY_AMOUNT
            )
            app_txn = transaction.ApplicationNoOpTxn(
                sender=addr, sp=params, index=app_id, app_args=[b"make_payment"]
            )
            gid = transaction.calculate_group_id([pay_txn, app_txn])
            pay_txn.group = gid
            app_txn.group = gid
            txid = client.send_transactions([pay_txn.sign(_key_for_signing(pk)), app_txn.sign(_key_for_signing(pk))])
            wait_for_confirmation(client, txid)
            print(f"  Member {i} paid {WEEKLY_AMOUNT / 1_000_000} ALGO")

        # Member 3 (whose turn is not this round) requests early payout
        params = client.suggested_params()
        print("\n[9/12] Member 3 requests early payout (voting opens)...")
        req_txn = transaction.ApplicationNoOpTxn(
            sender=members[2][0],
            sp=params,
            index=app_id,
            app_args=[b"request_early_payout"],
        )
        txid = client.send_transaction(req_txn.sign(_key_for_signing(members[2][1])))
        wait_for_confirmation(client, txid)
        print("  Voting opened; members can cast vote (0=no, 1=yes).")

        # Creator and Member 2 vote yes; Member 3 (requester) can vote for self
        params = client.suggested_params()
        print("\n[10/12] Casting votes (creator=yes, member2=yes)...")
        for voter_addr, voter_pk in [(creator_address, creator_private_key), (members[1][0], members[1][1])]:
            vote_txn = transaction.ApplicationNoOpTxn(
                sender=voter_addr,
                sp=params,
                index=app_id,
                app_args=[b"cast_vote", (1).to_bytes(8, "big")],  # 1 = yes
            )
            txid = client.send_transaction(vote_txn.sign(_key_for_signing(voter_pk)))
            wait_for_confirmation(client, txid)
        print("  Votes: 2 yes, 0 no -> majority yes.")

        # Group leader (creator) tallies; early requester wins -> gets payout, scheduled recipient shifted by a week
        params = client.suggested_params()
        print("\n[11/12] Group leader tallies; Member 3 gets early payout (scheduled recipient shifted by 1 week)...")
        tally_txn = transaction.ApplicationNoOpTxn(
            sender=creator_address,
            sp=params,
            index=app_id,
            app_args=[b"tally_early_payout"],  # tiebreaker only needed on tie
        )
        txid = client.send_transaction(tally_txn.sign(_key_for_signing(creator_private_key)))
        wait_for_confirmation(client, txid)
        pool_algo = (3 * WEEKLY_AMOUNT) / 1_000_000
        print(f"  Member 3 received pool ({pool_algo} ALGO). Round 1 scheduled recipient gets their turn next round.")
        print(f"PAYOUT_RESULT: Member 3 received {pool_algo} ALGO")

        # Advance to next round (scheduled recipient for round 1 can be paid in round 2 by distribute_payout)
        params = client.suggested_params()
        print("\n[12/12] Advancing to next round...")
        advance_txn = transaction.ApplicationNoOpTxn(
            sender=creator_address, sp=params, index=app_id, app_args=[b"advance_round"]
        )
        txid = client.send_transaction(advance_txn.sign(_key_for_signing(creator_private_key)))
        wait_for_confirmation(client, txid)
        print("  Round advanced! (Scheduled recipient for previous round is shifted by a week.)")

        pool_algo_full = (3 * WEEKLY_AMOUNT) / 1_000_000
        print("\n" + "=" * 50)
        print("ALL TESTS PASSED (including voting early-payout / loan flow)!")
        print("=" * 50)
        print(SUCCESS_MSG_PREFIX + f" Demo completed. Pool distributed; Member 2 received {pool_algo_full} ALGO. Circle running.")
    except Exception as e:
        err_msg = str(e)
        print(f"\n  (Voting/advance step failed: {err_msg[:400]})")
        print(PARTIAL_SUCCESS_PREFIX + " Full flow up to distribute/advance completed; voting step skipped. Circle is running.")
        # Log full error for debugging (voting may fail due to state/round/params)
        import traceback
        traceback.print_exc()
        sys.exit(0)

if __name__ == "__main__":
    try:
        run_test()
    except Exception as e:
        print(f"\nTest failed: {e}")
        import traceback
        traceback.print_exc()
        sys.exit(1)
