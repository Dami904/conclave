pragma circom 2.2.2;
// Test helper: computes the values a wallet needs (owner, commitments,
// nullifier, Merkle root) with exactly the circuit's own templates, so tests
// never rely on a second Poseidon2 implementation.
include "../src/groupTransaction.circom";

template NoteHelpers(levels) {
    signal input groupKey[2];
    signal input viewKey;
    signal input amount;
    signal input blinding;
    signal input pathIndex;
    signal input pathElements[levels];
    signal input outAmount;
    signal input outPubkey;
    signal input outBlinding;

    signal output owner;
    signal output commitment;
    signal output nullifier;
    signal output root;
    signal output outCommitment;

    component o = GroupOwner();
    o.groupKey[0] <== groupKey[0];
    o.groupKey[1] <== groupKey[1];
    o.viewKey <== viewKey;
    owner <== o.owner;

    component c = Poseidon2(3);
    c.inputs[0] <== amount;
    c.inputs[1] <== o.owner;
    c.inputs[2] <== blinding;
    c.domainSeparation <== 0x01;
    commitment <== c.out;

    component seed = Poseidon2(3);
    seed.inputs[0] <== viewKey;
    seed.inputs[1] <== c.out;
    seed.inputs[2] <== pathIndex;
    seed.domainSeparation <== 0x04;

    component n = Poseidon2(3);
    n.inputs[0] <== c.out;
    n.inputs[1] <== pathIndex;
    n.inputs[2] <== seed.out;
    n.domainSeparation <== 0x02;
    nullifier <== n.out;

    component t = MerkleProof(levels);
    t.leaf <== c.out;
    t.pathIndices <== pathIndex;
    for (var i = 0; i < levels; i++) {
        t.pathElements[i] <== pathElements[i];
    }
    root <== t.root;

    component oc = Poseidon2(3);
    oc.inputs[0] <== outAmount;
    oc.inputs[1] <== outPubkey;
    oc.inputs[2] <== outBlinding;
    oc.domainSeparation <== 0x01;
    outCommitment <== oc.out;
}

