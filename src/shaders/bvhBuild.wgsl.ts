export const bvhBuildWgsl = `
struct BVHNode {
    aabbMin: vec3<f32>,
    leftChild: u32,
    aabbMax: vec3<f32>,
    rightChild: u32,
    // leaf node if rightChild is 0xFFFFFFFF, then leftChild is splat index
};

@group(0) @binding(0) var<storage, read> sortedMortonCodes: array<u32>;
@group(0) @binding(1) var<storage, read_write> bvhNodes: array<BVHNode>;
@group(0) @binding(2) var<storage, read> sortedIndices: array<u32>;
@group(0) @binding(3) var<storage, read> splatCenters: array<vec4<f32>>; // xyz: position, w: radius

// Count leading zeros of XOR to find length of common prefix
fn delta(i: i32, j: i32, numSplats: i32) -> i32 {
    if (j < 0 || j >= numSplats) {
        return -1;
    }
    let codeI = sortedMortonCodes[u32(i)];
    let codeJ = sortedMortonCodes[u32(j)];
    if (codeI == codeJ) {
        // Fallback to index appending to handle duplicate codes
        return 32 + countLeadingZeros(u32(i) ^ u32(j));
    }
    return i32(countLeadingZeros(codeI ^ codeJ));
}

// Generates one leaf node per sorted splat. Leaves live after the
// (numSplats - 1) internal nodes and record the ORIGINAL splat index
// (via the sorted index mapping) plus the splat bounding box.
fn buildLeaf(leafIdx: u32, numSplats: u32) {
    let splatIdx = sortedIndices[leafIdx];
    let center = splatCenters[splatIdx];
    let radius = max(center.w, 1e-6);

    let nodeIdx = (numSplats - 1u) + leafIdx;
    bvhNodes[nodeIdx].aabbMin = center.xyz - vec3<f32>(radius);
    bvhNodes[nodeIdx].aabbMax = center.xyz + vec3<f32>(radius);
    bvhNodes[nodeIdx].leftChild = splatIdx;      // original splat index
    bvhNodes[nodeIdx].rightChild = 0xFFFFFFFFu;  // leaf marker
}

@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) global_id: vec3<u32>) {
    let i = i32(global_id.x);
    let numSplats = i32(arrayLength(&sortedMortonCodes));

    // Threads [numSplats - 1, 2 * numSplats - 1) generate the leaf nodes so
    // internal nodes and leaves together form a complete, queryable tree.
    if (i >= numSplats - 1) {
        let leafIdx = u32(i) - u32(numSplats - 1);
        if (leafIdx < u32(numSplats)) {
            buildLeaf(leafIdx, u32(numSplats));
        }
        return;
    }

    // T. Karras (2012) Hierarchy Construction Algorithm
    // 1. Determine direction of range (+1 or -1)
    let d = sign(delta(i, i + 1, numSplats) - delta(i, i - 1, numSplats));

    // 2. Compute upper bound for the length of the range
    let deltaMin = delta(i, i - d, numSplats);
    var lMax = 2;
    while (delta(i, i + lMax * d, numSplats) > deltaMin) {
        lMax = lMax * 2;
    }

    // 3. Find the other end using binary search
    var l = 0;
    var t = lMax / 2;
    while (t > 0) {
        if (delta(i, i + (l + t) * d, numSplats) > deltaMin) {
            l = l + t;
        }
        t = t / 2;
    }
    let j = i + l * d;

    // 4. Find the split position using binary search
    let deltaNode = delta(i, j, numSplats);
    var s = 0;
    var splitT = (l + 1) / 2;
    while (splitT > 0) {
        if (delta(i, i + (s + splitT) * d, numSplats) > deltaNode) {
            s = s + splitT;
        }
        if (splitT == 1) {
            break;
        }
        splitT = (splitT + 1) / 2;
    }
    let gamma = i + s * d + min(d, 0);

    // 5. Output child pointers to BVH Node array
    // Leaves are encoded with MSB set (0x80000000u); the leaf node lives at
    // (numSplats - 1) + leafIndex in the combined node array.
    var leftIdx = u32(gamma);
    if (min(i, j) == gamma) {
        leftIdx = leftIdx | 0x80000000u;
    }

    var rightIdx = u32(gamma + 1);
    if (max(i, j) == gamma + 1) {
        rightIdx = rightIdx | 0x80000000u;
    }

    bvhNodes[u32(i)].leftChild = leftIdx;
    bvhNodes[u32(i)].rightChild = rightIdx;
    bvhNodes[u32(i)].aabbMin = vec3<f32>(-1.0, -1.0, -1.0);
    bvhNodes[u32(i)].aabbMax = vec3<f32>(1.0, 1.0, 1.0);
}
`;

export const bvhBuildShader = bvhBuildWgsl;
