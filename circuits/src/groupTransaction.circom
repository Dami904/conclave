pragma circom 2.2.2;
// Conclave: a joint-split transaction whose inputs can only be spent with a
// threshold (FROST) Schnorr signature by the owning team.
//
// Adapted from Stellar Private Payments' transaction.circom (Nethermind,
// Apache-2.0, itself adapted from tornado-nova). See circuits/vendor/spp.
//
// What changes compared with the upstream circuit:
//   upstream: owner public key = H(privateKey); knowing privateKey spends.
//   Conclave: owner = H(groupKey.x, groupKey.y, viewKey). The view key, shared
//             by all members, finds notes and derives nullifiers but cannot
//             spend: every spend must also carry a valid Schnorr signature
//             by groupKey, whose secret is split between members and never
//             assembled.
//
// The signed message binds everything the transaction does: every nullifier,
// every output commitment, the public amount (deposit, withdrawal and fee),
// the external data hash (recipient, encrypted notes) and an expiry ledger
// that the pool contract checks against chain time. It does NOT bind the
// Merkle root, so an approval stays valid while the tree grows; double
// spending is still stopped by the nullifiers.
//
// The signature check is always enforced (no "enabled" switch), so there is
// no input pattern that skips it.

include "../vendor/spp/poseidon2/poseidon2_hash.circom";
include "../vendor/spp/merkleProof.circom";
include "circomlib/circuits/poseidon.circom";
include "circomlib/circuits/comparators.circom";
include "circomlib/circuits/bitify.circom";
include "../../packages/frost-bjj/circuits/schnorr_verify.circom";

// Domain tag for the signed message: ASCII "conclave.spend.v1".
function SPEND_TAG() { return 0x636f6e636c6176652e7370656e642e7631; }

// Domain separation for Poseidon2, continuing the upstream numbering
// (0x01 commitment, 0x02 nullifier, 0x03 keypair, 0x04 signature).
function OWNER_DOMAIN() { return 0x05; }

// owner = Poseidon2(groupKey.x, groupKey.y, viewKey)
template GroupOwner() {
    signal input groupKey[2];
    signal input viewKey;
    signal output owner;

    component h = Poseidon2(3);
    h.inputs[0] <== groupKey[0];
    h.inputs[1] <== groupKey[1];
    h.inputs[2] <== viewKey;
    h.domainSeparation <== OWNER_DOMAIN();
    owner <== h.out;
}

// The message the team signs: Poseidon(tag, publicAmount, extDataHash, expiry,
// nullifiers..., outputCommitments...). circomlib Poseidon, which the FROST
// library computes identically in JavaScript.
template SpendMessage(nIns, nOuts) {
    signal input publicAmount;
    signal input extDataHash;
    signal input expiry;
    signal input inputNullifier[nIns];
    signal input outputCommitment[nOuts];
    signal output out;

    component h = Poseidon(4 + nIns + nOuts);
    h.inputs[0] <== SPEND_TAG();
    h.inputs[1] <== publicAmount;
    h.inputs[2] <== extDataHash;
    h.inputs[3] <== expiry;
    for (var i = 0; i < nIns; i++) {
        h.inputs[4 + i] <== inputNullifier[i];
    }
    for (var i = 0; i < nOuts; i++) {
        h.inputs[4 + nIns + i] <== outputCommitment[i];
    }
    out <== h.out;
}

template GroupTransaction(levels, nIns, nOuts) {
    /** PUBLIC INPUTS **/
    signal input root;
    signal input publicAmount;   // extAmount - fee, as upstream
    signal input extDataHash;
    signal input expiry;         // last ledger at which the pool accepts this spend
    signal input inputNullifier[nIns];
    signal input outputCommitment[nOuts];

    /** PRIVATE INPUTS **/
    // The spending team: its FROST group key, shared view key and signature.
    signal input groupKey[2];
    signal input viewKey;
    signal input sigS;
    signal input sigE;
    // Inputs (all owned by this team).
    signal input inAmount[nIns];
    signal input inBlinding[nIns];
    signal input inPathIndices[nIns];
    signal input inPathElements[nIns][levels];
    // Outputs.
    signal input outAmount[nOuts];
    signal input outPubkey[nOuts];
    signal input outBlinding[nOuts];

    // 1. The team's owner value.
    component owner = GroupOwner();
    owner.groupKey[0] <== groupKey[0];
    owner.groupKey[1] <== groupKey[1];
    owner.viewKey <== viewKey;

    // 2. The team signed exactly this transaction.
    component message = SpendMessage(nIns, nOuts);
    message.publicAmount <== publicAmount;
    message.extDataHash <== extDataHash;
    message.expiry <== expiry;
    for (var i = 0; i < nIns; i++) {
        message.inputNullifier[i] <== inputNullifier[i];
    }
    for (var i = 0; i < nOuts; i++) {
        message.outputCommitment[i] <== outputCommitment[i];
    }

    component signature = SchnorrVerify();
    signature.enabled <== 1;
    signature.msg <== message.out;
    signature.pubkey[0] <== groupKey[0];
    signature.pubkey[1] <== groupKey[1];
    signature.s <== sigS;
    signature.e <== sigE;

    // 3. Inputs: commitments, nullifiers and Merkle membership, as upstream,
    //    with the team's owner value in place of H(privateKey) and the view key
    //    in place of the private key inside the nullifier.
    component inCommitment[nIns];
    component inNullifierSeed[nIns];
    component inNullifier[nIns];
    component inTree[nIns];
    component inCheckRoot[nIns];
    var sumIns = 0;

    for (var tx = 0; tx < nIns; tx++) {
        inCommitment[tx] = Poseidon2(3);
        inCommitment[tx].inputs[0] <== inAmount[tx];
        inCommitment[tx].inputs[1] <== owner.owner;
        inCommitment[tx].inputs[2] <== inBlinding[tx];
        inCommitment[tx].domainSeparation <== 0x01;

        inNullifierSeed[tx] = Poseidon2(3);
        inNullifierSeed[tx].inputs[0] <== viewKey;
        inNullifierSeed[tx].inputs[1] <== inCommitment[tx].out;
        inNullifierSeed[tx].inputs[2] <== inPathIndices[tx];
        inNullifierSeed[tx].domainSeparation <== 0x04;

        inNullifier[tx] = Poseidon2(3);
        inNullifier[tx].inputs[0] <== inCommitment[tx].out;
        inNullifier[tx].inputs[1] <== inPathIndices[tx];
        inNullifier[tx].inputs[2] <== inNullifierSeed[tx].out;
        inNullifier[tx].domainSeparation <== 0x02;
        inNullifier[tx].out === inputNullifier[tx];

        inTree[tx] = MerkleProof(levels);
        inTree[tx].leaf <== inCommitment[tx].out;
        inTree[tx].pathIndices <== inPathIndices[tx];
        for (var i = 0; i < levels; i++) {
            inTree[tx].pathElements[i] <== inPathElements[tx][i];
        }

        // Zero-amount inputs are placeholders and need no Merkle proof.
        inCheckRoot[tx] = ForceEqualIfEnabled();
        inCheckRoot[tx].in[0] <== root;
        inCheckRoot[tx].in[1] <== inTree[tx].root;
        inCheckRoot[tx].enabled <== inAmount[tx];

        sumIns += inAmount[tx];
    }

    // 4. Outputs, as upstream.
    component outCommitment[nOuts];
    component outAmountCheck[nOuts];
    var sumOuts = 0;

    for (var tx = 0; tx < nOuts; tx++) {
        outCommitment[tx] = Poseidon2(3);
        outCommitment[tx].inputs[0] <== outAmount[tx];
        outCommitment[tx].inputs[1] <== outPubkey[tx];
        outCommitment[tx].inputs[2] <== outBlinding[tx];
        outCommitment[tx].domainSeparation <== 0x01;
        outCommitment[tx].out === outputCommitment[tx];

        outAmountCheck[tx] = Num2Bits(248);
        outAmountCheck[tx].in <== outAmount[tx];

        sumOuts += outAmount[tx];
    }

    // 5. No repeated nullifiers within one transaction.
    component sameNullifiers[nIns * (nIns - 1) / 2];
    var index = 0;
    for (var i = 0; i < nIns - 1; i++) {
        for (var j = i + 1; j < nIns; j++) {
            sameNullifiers[index] = IsEqual();
            sameNullifiers[index].in[0] <== inputNullifier[i];
            sameNullifiers[index].in[1] <== inputNullifier[j];
            sameNullifiers[index].out === 0;
            index++;
        }
    }

    // 6. Value is conserved.
    sumIns + publicAmount === sumOuts;
}
