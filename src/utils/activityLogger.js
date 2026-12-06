import Activity from '../models/Activity.js';

export const logActivity = async ({
  entityType,
  entityId,
  client = null,
  action,
  summary,
  metadata = {},
  performedBy,
}) => {
  if (!performedBy || !entityId) return null;
  try {
    return await Activity.create({
      entityType,
      entityId,
      client,
      action,
      summary,
      metadata,
      performedBy,
    });
  } catch (err) {
    console.error('Activity logging error:', err.message);
    return null;
  }
};
