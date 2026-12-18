import { buildAustinSample, writeAustinSampleOutput } from './austinSampleBuilder.ts';

const output = buildAustinSample();
writeAustinSampleOutput(output);
const file = output.files[0];
console.log(
    `Built ${output.manifest.datasetId} v${output.manifest.datasetVersion}: ${output.graph.nodes.length} nodes, ${output.graph.edges.length} edges, ${output.graph.pois.length} POIs; ${file.path} (${file.bytes.byteLength} bytes)`
);
