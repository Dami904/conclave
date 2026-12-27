pragma circom 2.2.2;
include "groupTransaction.circom";

component main {public [root, publicAmount, extDataHash, expiry, inputNullifier, outputCommitment]} = GroupTransaction(20, 2, 2);
