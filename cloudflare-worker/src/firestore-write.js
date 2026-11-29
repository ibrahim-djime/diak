export function parseBatchGetResponse(payload) {
  const text = String(payload || "").trim().replace(/^\)\]\}'\s*/, "");
  if (!text) return [];

  try {
    const parsed = JSON.parse(text);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch (error) {
    return text.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
  }
}

export function createFirestoreDocumentWrite(documentName, fields, exists) {
  const fieldPaths = Object.keys(fields);
  return {
    update: { name: documentName, fields },
    updateMask: { fieldPaths },
    currentDocument: { exists }
  };
}

export function assertBatchWriteSuccess(response, expectedWriteCount) {
  const statuses = response && response.status;
  if (!Array.isArray(statuses) || statuses.length !== expectedWriteCount) {
    throw new Error(`Firestore batchWrite returned ${Array.isArray(statuses) ? statuses.length : 0} statuses for ${expectedWriteCount} writes.`);
  }

  const failedIndex = statuses.findIndex((status) => Number(status && status.code || 0) !== 0);
  if (failedIndex !== -1) {
    const status = statuses[failedIndex] || {};
    throw new Error(`Firestore batchWrite failed at write ${failedIndex}: ${status.message || `code ${status.code}`}`);
  }
}