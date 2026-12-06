import mongoose from 'mongoose';
import Payment from '../models/Payment.js';
import Project from '../models/Project.js';

export const getProjectPaymentSummary = async (projectId) => {
  const objectId = new mongoose.Types.ObjectId(projectId);
  const [agg] = await Payment.aggregate([
    { $match: { project: objectId } },
    {
      $group: {
        _id: '$project',
        totalReceived: { $sum: '$signedAmount' },
        paymentCount: { $sum: 1 },
      },
    },
  ]);

  const totalReceived = Number((agg?.totalReceived || 0).toFixed(2));
  const paymentCount = agg?.paymentCount || 0;
  return { totalReceived, paymentCount };
};

export const recalculateProjectPayments = async (projectId) => {
  const project = await Project.findById(projectId);
  if (!project) return null;

  const { totalReceived, paymentCount } = await getProjectPaymentSummary(projectId);
  const hasKnownTotal = project.totalAmount !== null && project.totalAmount !== undefined;

  if (paymentCount > 0) {
    project.totalReceived = totalReceived;
    project.remainingAmount = hasKnownTotal
      ? Number((project.totalAmount - totalReceived).toFixed(2))
      : null;

    if (hasKnownTotal) {
      if (project.remainingAmount <= 0) {
        project.paymentStatus = 'Paid';
      } else if (totalReceived > 0) {
        project.paymentStatus = 'Partially Paid';
      } else {
        project.paymentStatus = 'Payment Not Received';
      }
    } else if (totalReceived > 0) {
      project.paymentStatus = 'Partially Paid';
    }
  } else {
    if (hasKnownTotal) {
      project.totalReceived = 0;
      project.remainingAmount = Number(project.totalAmount.toFixed(2));
    } else {
      // Preserve explicit 0 vs null (unknown/not specified) when no payments are recorded
      if (project.totalReceived === undefined) {
        project.totalReceived = null;
      }
      project.remainingAmount = null;
    }
  }

  await project.save();
  return project;
};
