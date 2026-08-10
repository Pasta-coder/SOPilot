const { QdrantClient } = require('@qdrant/js-client-rest');

const VECTOR_SIZE = 1024; // Voyage AI voyage-3 with output_dimension=1024

const qdrant = new QdrantClient({
  url: process.env.QDRANT_URL || 'http://localhost:6333',
  apiKey: process.env.QDRANT_API_KEY || undefined,
});

const COLLECTIONS = {
  KNOWLEDGE: 'sop_knowledge',
  TASK_STATE: 'task_state',
  USER_MEMORY: 'user_memory',
  SIMILAR_CASES: 'similar_cases',
};

async function initCollections() {
  for (const key in COLLECTIONS) {
    const name = COLLECTIONS[key];
    try {
      const exists = await qdrant.collectionExists(name);
      if (!exists.exists) {
        await qdrant.createCollection(name, {
          vectors: { size: VECTOR_SIZE, distance: 'Cosine' },
        });
        console.log(`✅ Created collection: ${name}`);
      } else {
        console.log(`Collection already exists: ${name}`);
      }
    } catch (e) {
      console.error(`Error checking/creating collection ${name}:`, e.message || e);
    }
  }

  // Create payload indexes required for filtering (Qdrant Cloud requires these)
  const indexDefs = [
    { collection: COLLECTIONS.KNOWLEDGE, field: 'workflow', schema: 'keyword' },
    { collection: COLLECTIONS.KNOWLEDGE, field: 'step_id', schema: 'keyword' },
    { collection: COLLECTIONS.KNOWLEDGE, field: 'risk_level', schema: 'keyword' },
    { collection: COLLECTIONS.KNOWLEDGE, field: 'session_id', schema: 'keyword' },
    { collection: COLLECTIONS.TASK_STATE, field: 'user_id', schema: 'keyword' },
    { collection: COLLECTIONS.TASK_STATE, field: 'workflow', schema: 'keyword' },
    { collection: COLLECTIONS.TASK_STATE, field: 'timestamp', schema: 'keyword' },
    { collection: COLLECTIONS.USER_MEMORY, field: 'user_id', schema: 'keyword' },
    { collection: COLLECTIONS.SIMILAR_CASES, field: 'workflow', schema: 'keyword' },
    { collection: COLLECTIONS.SIMILAR_CASES, field: 'risk_level', schema: 'keyword' },
  ];

  for (const idx of indexDefs) {
    try {
      await qdrant.createPayloadIndex(idx.collection, {
        field_name: idx.field,
        field_schema: idx.schema,
        wait: true,
      });
    } catch (e) {
      // Index may already exist — that's fine
      if (!e.message?.includes('already exists')) {
        console.error(`Index warning (${idx.collection}.${idx.field}):`, e.message || e);
      }
    }
  }
  console.log('Payload indexes ensured.');
}

// ────────────────────────────────────────────────────────
// Mandatory filtering query wrappers (§7.3)
// Every query MUST filter on user_id / workflow as applicable.
// ────────────────────────────────────────────────────────

async function querySopKnowledge(workflow, queryVector, limit = 3, sessionId = null) {
  const filterMust = [{ key: 'workflow', match: { value: workflow } }];
  if (sessionId) {
    filterMust.push({ key: 'session_id', match: { value: sessionId } });
  }

  const res = await qdrant.query(COLLECTIONS.KNOWLEDGE, {
    query: queryVector,
    limit,
    filter: {
      must: filterMust,
    },
    with_payload: true,
  });
  return res.points;
}

async function insertKnowledge(points) {
  await qdrant.upsert(COLLECTIONS.KNOWLEDGE, {
    wait: true,
    points
  });
}

async function queryTaskState(userId, workflow) {
  const res = await qdrant.scroll(COLLECTIONS.TASK_STATE, {
    filter: {
      must: [
        { key: 'user_id', match: { value: userId } },
        { key: 'workflow', match: { value: workflow } },
      ],
    },
    limit: 1,
    with_payload: true,
  });
  return res.points[0]?.payload || null;
}

async function updateTaskState(userId, workflow, stepId) {
  // Deterministic ID per user+workflow so we always overwrite (not accumulate)
  const { createHash } = require('crypto');
  const id = createHash('md5').update(`${userId}:${workflow}`).digest('hex');
  await qdrant.upsert(COLLECTIONS.TASK_STATE, {
    wait: true,
    points: [
      {
        id,
        vector: new Array(VECTOR_SIZE).fill(0), // Dummy vector — task_state uses scroll, not vector search
        payload: {
          user_id: userId,
          workflow,
          step_id: stepId,
          timestamp: new Date().toISOString(),
          memory_type: 'task_state'
        }
      }
    ]
  });
}

async function queryUserMemory(userId, queryVector, limit = 2) {
  const res = await qdrant.query(COLLECTIONS.USER_MEMORY, {
    query: queryVector,
    limit,
    filter: {
      must: [{ key: 'user_id', match: { value: userId } }],
    },
    with_payload: true,
  });
  return res.points;
}

module.exports = {
  qdrant,
  COLLECTIONS,
  VECTOR_SIZE,
  initCollections,
  querySopKnowledge,
  queryTaskState,
  updateTaskState,
  queryUserMemory,
  insertKnowledge
};
