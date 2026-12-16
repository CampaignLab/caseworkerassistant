import type { RemoteObject } from "../lib/types.ts";

type Index = number;
type Uuid = string;
interface IndexedRemoteObject extends RemoteObject {
  index: Index;
}

interface ProcessInlineReferences extends Function {
  (briefingText: string, objects: RemoteObject[]): [
    fullProcessedText: string,
    {
      processedBriefing: string;
      referencesText: string;
      indexedObjects: IndexedRemoteObject[];
    }
  ];
}

/**
 * Maps inline UUID references within a briefing text to their corresponding
 * objects, returning the briefing text with mapped references.
 *
 * @param briefingText
 *   The briefing text containing inline UUID references wrapped in square
 *   brackets (e.g. [c82ff2ab-a06e-48ea-abad-9ec4ac733345]).
 * @param objects
 *   The array of objects to map the references to.
 * @returns
 *   An array of:
 *   1. The full processed briefing text with mapped references section.
 *   2. An object containing:
 *     - `processedBriefing`: The processed briefing text only.
 *     - `referencesText`: The mapped references section only.
 *     - `indexedObjects`: An array of referenced objects with indexes.
 * @example
 *   const briefing = "A sourced claim [c82ff2ab-a06e-48ea-abad-9ec4ac733345], ...";
 *   const objects = [{ uuid: "c82ff2ab-a06e-48ea-abad-9ec4ac733345", ... }, ...];
 *   const result = processInlineReferences(briefing, objects);
 */
const processInlineReferences: ProcessInlineReferences = function (
  briefingText,
  objects
) {
  const uuidRegex =
    /\[[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\]/gi;

  // Maps for constructing index references
  const indexByUuid: Map<Uuid, Index> = new Map();
  const objectsByIndex: Map<Index, RemoteObject> = new Map();

  // Map inline reference UUIDs to indexes for their matching objects
  const processedBriefing = briefingText.replace(uuidRegex, (match) => {
    const uuid = match.substring(1, match.length - 1); // Strip square brackets
    const matchingObject = objects.find((chunk) => chunk.uuid === uuid);

    if (!matchingObject) {
      console.error("No matching object found for UUID:", uuid);
      return "";
    }

    let index = indexByUuid.get(uuid);
    if (!index) {
      // Add matching object to the maps with an incremented index
      index = indexByUuid.size + 1;
      indexByUuid.set(uuid, index);
      objectsByIndex.set(index, matchingObject);
    }

    // Replace the inline UUID reference with the referenced object index
    return `[${index}]`;
  });

  const indexedObjects: IndexedRemoteObject[] = Array.from(
    objectsByIndex,
    ([index, object]) => ({ index, ...object })
  );

  const referencesText = indexedObjects
    .map(({ index, properties: { content, fileName } }) =>
      [`[${index}] ${fileName}`, `“…${content}…”`].join("\n    ")
    )
    .join("\n\n");
  const fullProcessedText = [
    processedBriefing,
    "",
    "References:",
    referencesText,
  ].join("\n");

  console.info(
    `Mapped ${objectsByIndex.size} inline references out of ${objects.length} total objects`
  );
  return [
    fullProcessedText,
    { indexedObjects, processedBriefing, referencesText },
  ];
};

export default processInlineReferences;
