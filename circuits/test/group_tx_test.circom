pragma circom 2.2.2;
include "../src/groupTransaction.circom";

// Small tree for fast tests; same rules as group_tx_2_2.
component main {public [root, publicAmount, extDataHash, expiry, inputNullifier, outputCommitment]} = GroupTransaction(5, 2, 2);
