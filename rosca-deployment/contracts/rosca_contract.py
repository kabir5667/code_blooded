# contracts/rosca_contract.py
from pyteal import *

def approval_program():
    """
    ROSCA Smart Contract - Approval Program
    Handles rotating savings circle with weekly deposits and payouts.

    Loan / early payout (during an ongoing cycle):
    - If a member needs money before their turn, they request an early payout.
    - Members vote (yes=1 / no=0). If majority yes -> requester gets the pool;
      the person whose turn it was is shifted by a week (one payout per round).
    - If tie, the group leader (creator) decides via tally_early_payout(tiebreaker):
      tiebreaker=1 approve, tiebreaker=0 reject.
    """
    
    # Global state keys
    key_circle_active = Bytes("circle_active")
    key_current_round = Bytes("current_round")
    key_weekly_amount = Bytes("weekly_amount")
    key_total_members = Bytes("total_members")
    key_round_start_time = Bytes("round_start_time")
    key_week_duration = Bytes("week_duration")
    key_creator = Bytes("creator")
    key_last_paid_round = Bytes("last_paid_round")
    # Early payout (voting) state
    key_early_requester = Bytes("early_requester")
    key_early_request_id = Bytes("early_request_id")
    key_early_request_active = Bytes("early_req_active")
    key_yes_count = Bytes("yes_count")
    key_no_count = Bytes("no_count")
    
    # Local state keys (per member)
    key_is_member = Bytes("is_member")
    key_member_index = Bytes("member_index")
    key_paid_this_round = Bytes("paid_this_round")
    key_is_defaulter = Bytes("is_defaulter")
    key_total_paid = Bytes("total_paid")
    key_has_received = Bytes("has_received")
    key_my_vote_request_id = Bytes("my_vote_req_id")
    key_my_vote = Bytes("my_vote")
    
    # Method selectors
    on_creation = Txn.application_id() == Int(0)
    on_opt_in = Txn.on_completion() == OnComplete.OptIn
    on_close_out = Txn.on_completion() == OnComplete.CloseOut
    on_update = Txn.on_completion() == OnComplete.UpdateApplication
    on_delete = Txn.on_completion() == OnComplete.DeleteApplication
    
    # Subroutines
    @Subroutine(TealType.uint64)
    def is_creator():
        return Txn.sender() == App.globalGet(key_creator)
    
    @Subroutine(TealType.uint64)
    def is_member(account: Expr):
        return App.localGet(account, key_is_member)
    
    # Initialize the contract
    handle_creation = Seq([
        App.globalPut(key_circle_active, Int(0)),
        App.globalPut(key_current_round, Int(0)),
        App.globalPut(key_weekly_amount, Btoi(Txn.application_args[0])),  # Weekly amount
        App.globalPut(key_total_members, Int(0)),
        App.globalPut(key_week_duration, Int(604800)),  # 7 days in seconds
        App.globalPut(key_round_start_time, Int(0)),
        App.globalPut(key_creator, Txn.sender()),
        App.globalPut(key_last_paid_round, Int(0)),
        App.globalPut(key_early_request_id, Int(0)),
        App.globalPut(key_early_request_active, Int(0)),
        Approve()
    ])
    
    # Member joins the circle
    handle_opt_in = Seq([
        Assert(App.globalGet(key_circle_active) == Int(0)),  # Can only join before circle starts
        Assert(App.globalGet(key_total_members) < Int(20)),  # Max 20 members
        
        App.localPut(Txn.sender(), key_is_member, Int(1)),
        App.localPut(Txn.sender(), key_member_index, App.globalGet(key_total_members)),
        App.localPut(Txn.sender(), key_paid_this_round, Int(0)),
        App.localPut(Txn.sender(), key_is_defaulter, Int(0)),
        App.localPut(Txn.sender(), key_total_paid, Int(0)),
        App.localPut(Txn.sender(), key_has_received, Int(0)),
        App.localPut(Txn.sender(), key_my_vote_request_id, Int(0)),
        App.localPut(Txn.sender(), key_my_vote, Int(0)),
        
        App.globalPut(key_total_members, App.globalGet(key_total_members) + Int(1)),
        Approve()
    ])
    
    # Start the circle (creator only)
    start_circle = Seq([
        Assert(is_creator()),
        Assert(App.globalGet(key_circle_active) == Int(0)),
        Assert(App.globalGet(key_total_members) >= Int(3)),  # Minimum 3 members
        
        App.globalPut(key_circle_active, Int(1)),
        App.globalPut(key_current_round, Int(0)),
        App.globalPut(key_round_start_time, Global.latest_timestamp()),
        Approve()
    ])
    
    # Make weekly payment
    make_payment = Seq([
        Assert(App.globalGet(key_circle_active) == Int(1)),
        Assert(is_member(Txn.sender())),
        Assert(App.localGet(Txn.sender(), key_is_defaulter) == Int(0)),
        Assert(App.localGet(Txn.sender(), key_paid_this_round) == Int(0)),
        
        # Verify payment transaction
        Assert(Gtxn[Txn.group_index() - Int(1)].type_enum() == TxnType.Payment),
        Assert(Gtxn[Txn.group_index() - Int(1)].receiver() == Global.current_application_address()),
        Assert(Gtxn[Txn.group_index() - Int(1)].amount() == App.globalGet(key_weekly_amount)),
        Assert(Gtxn[Txn.group_index() - Int(1)].sender() == Txn.sender()),
        
        # Mark as paid
        App.localPut(Txn.sender(), key_paid_this_round, Int(1)),
        App.localPut(Txn.sender(), key_total_paid, 
                     App.localGet(Txn.sender(), key_total_paid) + App.globalGet(key_weekly_amount)),
        Approve()
    ])
    
    # Distribute pooled funds (scheduled recipient; one payout per round)
    distribute_payout = Seq([
        Assert(App.globalGet(key_circle_active) == Int(1)),
        Assert(is_creator()),
        Assert(App.globalGet(key_last_paid_round) != App.globalGet(key_current_round)),
        
        # Send payout via inner transaction
        InnerTxnBuilder.Begin(),
        InnerTxnBuilder.SetFields({
            TxnField.type_enum: TxnType.Payment,
            TxnField.receiver: Txn.accounts[1],  # Receiver passed as account argument
            TxnField.amount: App.globalGet(key_weekly_amount) * App.globalGet(key_total_members),
            TxnField.fee: Int(1000)  # Minimum fee for inner tx
        }),
        InnerTxnBuilder.Submit(),
        
        App.globalPut(key_last_paid_round, App.globalGet(key_current_round)),
        Approve()
    ])
    
    # Advance to next round
    advance_round = Seq([
        Assert(is_creator()),
        
        App.globalPut(key_current_round, App.globalGet(key_current_round) + Int(1)),
        App.globalPut(key_round_start_time, Global.latest_timestamp()),
        
        Approve()
    ])
    
    # Mark member as defaulter
    mark_defaulter = Seq([
        Assert(is_creator()),
        Assert(App.globalGet(key_circle_active) == Int(1)),
        
        App.localPut(Txn.accounts[1], key_is_defaulter, Int(1)),
        App.globalPut(key_circle_active, Int(2)),  # Freeze circle
        Approve()
    ])
    
    # Request refund
    request_refund = Seq([
        Assert(App.globalGet(key_circle_active) == Int(2)),  # Circle must be frozen
        Assert(is_member(Txn.sender())),
        Assert(App.localGet(Txn.sender(), key_has_received) == Int(0)),
        Assert(App.localGet(Txn.sender(), key_total_paid) > Int(0)),
        
        # Refund member's contributions
        InnerTxnBuilder.Begin(),
        InnerTxnBuilder.SetFields({
            TxnField.type_enum: TxnType.Payment,
            TxnField.receiver: Txn.sender(),
            TxnField.amount: App.localGet(Txn.sender(), key_total_paid),
            TxnField.fee: Int(1000)  # Minimum fee for inner tx
        }),
        InnerTxnBuilder.Submit(),
        
        App.localPut(Txn.sender(), key_total_paid, Int(0)),
        Approve()
    ])
    
    # Request early payout (member needs money before their turn) — opens voting
    request_early_payout = Seq([
        Assert(App.globalGet(key_circle_active) == Int(1)),
        Assert(is_member(Txn.sender())),
        Assert(App.localGet(Txn.sender(), key_is_defaulter) == Int(0)),
        Assert(App.globalGet(key_early_request_active) == Int(0)),
        Assert(App.globalGet(key_last_paid_round) != App.globalGet(key_current_round)),
        
        App.globalPut(key_early_request_active, Int(1)),
        App.globalPut(key_early_request_id, App.globalGet(key_early_request_id) + Int(1)),
        App.globalPut(key_early_requester, Txn.sender()),
        App.globalPut(key_yes_count, Int(0)),
        App.globalPut(key_no_count, Int(0)),
        Approve()
    ])
    
    # Cast vote: args[1] = 0 (no) or 1 (yes). One vote per member per request.
    cast_vote = Seq([
        Assert(App.globalGet(key_circle_active) == Int(1)),
        Assert(App.globalGet(key_early_request_active) == Int(1)),
        Assert(is_member(Txn.sender())),
        Assert(Txn.application_args.length() == Int(2)),
        Assert(Btoi(Txn.application_args[1]) <= Int(1)),
        Assert(App.localGet(Txn.sender(), key_my_vote_request_id) != App.globalGet(key_early_request_id)),
        
        App.localPut(Txn.sender(), key_my_vote_request_id, App.globalGet(key_early_request_id)),
        App.localPut(Txn.sender(), key_my_vote, Btoi(Txn.application_args[1])),
        If(Btoi(Txn.application_args[1]) == Int(1),
           App.globalPut(key_yes_count, App.globalGet(key_yes_count) + Int(1)),
           App.globalPut(key_no_count, App.globalGet(key_no_count) + Int(1))),
        Approve()
    ])
    
    # Tally vote and execute early payout if approved (creator/group leader only)
    # args[1] = tiebreaker: 0 (reject) or 1 (approve) — used only when yes_count == no_count
    tally_early_payout = Seq([
        Assert(is_creator()),
        Assert(App.globalGet(key_circle_active) == Int(1)),
        Assert(App.globalGet(key_early_request_active) == Int(1)),
        Assert(App.globalGet(key_last_paid_round) != App.globalGet(key_current_round)),
        
        If(
            App.globalGet(key_yes_count) > App.globalGet(key_no_count),
            # Majority yes: pay early requester (his turn; scheduled recipient shifted by a week)
            Seq([
                InnerTxnBuilder.Begin(),
                InnerTxnBuilder.SetFields({
                    TxnField.type_enum: TxnType.Payment,
                    TxnField.receiver: App.globalGet(key_early_requester),
                    TxnField.amount: App.globalGet(key_weekly_amount) * App.globalGet(key_total_members),
                    TxnField.fee: Int(1000)
                }),
                InnerTxnBuilder.Submit(),
                App.globalPut(key_last_paid_round, App.globalGet(key_current_round)),
                App.localPut(App.globalGet(key_early_requester), key_has_received, Int(1)),
                App.globalPut(key_early_request_active, Int(0)),
                Approve()
            ]),
            If(
                App.globalGet(key_no_count) > App.globalGet(key_yes_count),
                # Majority no: reject, clear voting state
                Seq([
                    App.globalPut(key_early_request_active, Int(0)),
                    Approve()
                ]),
                # Tie: group leader decides via args[1] (0 = reject, 1 = approve)
                If(
                    And(Txn.application_args.length() == Int(2), Btoi(Txn.application_args[1]) == Int(1)),
                    Seq([
                        InnerTxnBuilder.Begin(),
                        InnerTxnBuilder.SetFields({
                            TxnField.type_enum: TxnType.Payment,
                            TxnField.receiver: App.globalGet(key_early_requester),
                            TxnField.amount: App.globalGet(key_weekly_amount) * App.globalGet(key_total_members),
                            TxnField.fee: Int(1000)
                        }),
                        InnerTxnBuilder.Submit(),
                        App.globalPut(key_last_paid_round, App.globalGet(key_current_round)),
                        App.localPut(App.globalGet(key_early_requester), key_has_received, Int(1)),
                        App.globalPut(key_early_request_active, Int(0)),
                        Approve()
                    ]),
                    Seq([
                        App.globalPut(key_early_request_active, Int(0)),
                        Approve()
                    ])
                )
            )
        )
    ])
    
    # Route application calls
    handle_noop = Cond(
        [Txn.application_args[0] == Bytes("start_circle"), start_circle],
        [Txn.application_args[0] == Bytes("make_payment"), make_payment],
        [Txn.application_args[0] == Bytes("distribute_payout"), distribute_payout],
        [Txn.application_args[0] == Bytes("advance_round"), advance_round],
        [Txn.application_args[0] == Bytes("mark_defaulter"), mark_defaulter],
        [Txn.application_args[0] == Bytes("request_refund"), request_refund],
        [Txn.application_args[0] == Bytes("request_early_payout"), request_early_payout],
        [Txn.application_args[0] == Bytes("cast_vote"), cast_vote],
        [Txn.application_args[0] == Bytes("tally_early_payout"), tally_early_payout]
    )
    
    # Main program logic - THIS IS THE "program" VARIABLE!
    program = Cond(
        [on_creation, handle_creation],
        [on_opt_in, handle_opt_in],
        [on_close_out, Reject()],
        [on_update, Return(is_creator())],
        [on_delete, Return(is_creator())],
        [Txn.on_completion() == OnComplete.NoOp, handle_noop]
    )
    
    # Return the program
    return program


def clear_state_program():
    """
    Clear state program - called when account clears local state
    """
    return Approve()