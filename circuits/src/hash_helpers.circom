pragma circom 2.2.2;
// Exposes the pool's Merkle-node hash (Poseidon2 compression) so the app can
// keep its own copy of the pool's tree with exactly the circuit's code.
include "../vendor/spp/poseidon2/poseidon2_compress.circom";

template Compress() {
    signal input left;
    signal input right;
    signal output out;
    component c = PoseidonCompress();
    c.inputs[0] <== left;
    c.inputs[1] <== right;
    out <== c.out;
}

component main = Compress();
