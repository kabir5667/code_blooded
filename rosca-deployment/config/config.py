from algosdk.v2client import algod
import os
from dotenv import load_dotenv

load_dotenv()

# TestNet configuration
ALGOD_ADDRESS = "https://testnet-api.algonode.cloud"
ALGOD_TOKEN = ""  # Public node, no token needed

# Create algod client
def get_algod_client():
    return algod.AlgodClient(ALGOD_TOKEN, ALGOD_ADDRESS)

# Account configuration (creator account)
CREATOR_MNEMONIC = os.getenv("CREATOR_MNEMONIC")  # Store in .env file

# Contract parameters for testing (0.1 ALGO per contribution; min balance 1.5 ALGO)
WEEKLY_AMOUNT = 100_000  # 0.1 ALGO in microAlgos