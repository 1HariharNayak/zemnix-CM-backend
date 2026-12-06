import Payment, { PAYMENT_METHODS, PAYMENT_TYPES } from '../models/Payment.js';
import Project from '../models/Project.js';
import Client from '../models/Client.js';
import { ApiError } from '../middleware/errorHandler.js';
import { logActivity } from '../utils/activityLogger.js';
import {
  getProjectPaymentSummary,
  recalculateProjectPayments,
} from '../utils/paymentCalculator.js';
import {
  escapeRegex,
  isValidObjectId,
  parseDateOrNull,
  parsePagination,
} from '../utils/validators.js';

export const getPayments = async (req, res, next) => {
  try {
    const { page, limit, skip } = parsePagination(req.query);
    const {
      search,
      clientId,
      projectId,
      paymentMethod,
      paymentType,
      entryType,
      startDate,
      endDate,
    } = req.query;

    const filter = {};
    if (clientId) {
      if (!isValidObjectId(clientId)) throw new ApiError(400, 'Invalid client ID.');
      filter.client = clientId;
    }
    if (projectId) {
      if (!isValidObjectId(projectId)) throw new ApiError(400, 'Invalid project ID.');
      filter.project = projectId;
    }
    if (paymentMethod && PAYMENT_METHODS.includes(paymentMethod)) {
      filter.paymentMethod = paymentMethod;
    }
    if (paymentType && PAYMENT_TYPES.includes(paymentType)) {
      filter.paymentType = paymentType;
    }
    if (entryType && ['Payment', 'Refund', 'Adjustment'].includes(entryType)) {
      filter.entryType = entryType;
    }

    if (startDate || endDate) {
      filter.paymentDate = {};
      if (startDate) {
        const s = parseDateOrNull(startDate);
        if (s) {
          s.setHours(0, 0, 0, 0);
          filter.paymentDate.$gte = s;
        }
      }
      if (endDate) {
        const e = parseDateOrNull(endDate);
        if (e) {
          e.setHours(23, 59, 59, 999);
          filter.paymentDate.$lte = e;
        }
      }
      if (!Object.keys(filter.paymentDate).length) delete filter.paymentDate;
    }

    if (search && String(search).trim()) {
      const rx = new RegExp(escapeRegex(String(search).trim()), 'i');
      const [matchingClients, matchingProjects] = await Promise.all([
        Client.find({ $or: [{ clientName: rx }, { contactPerson: rx }] }).distinct('_id'),
        Project.find({ projectName: rx }).distinct('_id'),
      ]);
      filter.$or = [
        { transactionRef: rx },
        { notes: rx },
        { adjustmentReason: rx },
        { client: { $in: matchingClients } },
        { project: { $in: matchingProjects } },
      ];
    }

    const [payments, total, summaryAgg] = await Promise.all([
      Payment.find(filter)
        .sort({ paymentDate: -1, createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate('client', 'clientName contactPerson')
        .populate('project', 'projectName totalAmount totalReceived remainingAmount status')
        .populate('createdBy', 'name')
        .populate('updatedBy', 'name')
        .populate('auditHistory.changedBy', 'name'),
      Payment.countDocuments(filter),
      Payment.aggregate([
        { $match: filter },
        {
          $group: {
            _id: null,
            netReceived: { $sum: '$signedAmount' },
            grossPayments: {
              $sum: { $cond: [{ $gt: ['$signedAmount', 0] }, '$signedAmount', 0] },
            },
            totalRefunds: {
              $sum: { $cond: [{ $lt: ['$signedAmount', 0] }, { $abs: '$signedAmount' }, 0] },
            },
          },
        },
      ]),
    ]);

    res.json({
      payments,
      summary: {
        netReceived: Number((summaryAgg[0]?.netReceived || 0).toFixed(2)),
        grossPayments: Number((summaryAgg[0]?.grossPayments || 0).toFixed(2)),
        totalRefunds: Number((summaryAgg[0]?.totalRefunds || 0).toFixed(2)),
      },
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit) || 1,
      },
    });
  } catch (err) {
    next(err);
  }
};

export const createPayment = async (req, res, next) => {
  try {
    const {
      project: projectId,
      amount,
      paymentDate,
      paymentMethod,
      transactionRef,
      paymentType,
      notes,
      confirmOverpayment = false,
    } = req.body;

    if (!projectId || !isValidObjectId(projectId)) {
      throw new ApiError(400, 'Please select a valid project.');
    }

    const parsedAmount = Number(amount);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      throw new ApiError(400, 'Payment amount must be greater than zero.');
    }
    const cleanAmount = Number(parsedAmount.toFixed(2));

    const project = await Project.findById(projectId).populate('client', 'clientName');
    if (!project) throw new ApiError(404, 'Selected project not found.');

    const { totalReceived } = await getProjectPaymentSummary(project._id);
    const hasKnownTotal = project.totalAmount !== null && project.totalAmount !== undefined;

    if (hasKnownTotal) {
      const currentBalance = Number((project.totalAmount - totalReceived).toFixed(2));
      if (cleanAmount > currentBalance && !confirmOverpayment) {
        return res.status(409).json({
          requiresConfirmation: true,
          code: 'EXCEEDS_BALANCE',
          message: `Payment of ${cleanAmount} exceeds the remaining project balance of ${Math.max(
            0,
            currentBalance
          )}. Confirm if you intentionally want to record this overpayment.`,
          projectTotal: project.totalAmount,
          totalReceived,
          currentBalance,
        });
      }
    }

    const cleanRef = transactionRef ? String(transactionRef).trim() : '';
    const validType = ['Advance', 'Partial Payment', 'Final Payment'].includes(paymentType)
      ? paymentType
      : 'Partial Payment';
    const validMethod = PAYMENT_METHODS.includes(paymentMethod)
      ? paymentMethod
      : 'Bank Transfer';

    const payment = await Payment.create({
      client: project.client._id,
      project: project._id,
      entryType: 'Payment',
      amount: cleanAmount,
      signedAmount: cleanAmount,
      paymentDate: parseDateOrNull(paymentDate) || new Date(),
      paymentMethod: validMethod,
      transactionRef: cleanRef,
      paymentType: validType,
      notes: notes ? String(notes).trim() : '',
      auditHistory: [
        {
          action: 'RECORDED',
          newAmount: cleanAmount,
          newSignedAmount: cleanAmount,
          newPaymentType: validType,
          reason: confirmOverpayment ? 'Recorded with overpayment confirmation' : 'Initial payment recorded',
          changedBy: req.user._id,
        },
      ],
      createdBy: req.user._id,
      updatedBy: req.user._id,
    });

    const updatedProject = await recalculateProjectPayments(project._id);

    await logActivity({
      entityType: 'Payment',
      entityId: payment._id,
      client: project.client._id,
      action: 'PAYMENT_RECORDED',
      summary: `Recorded ${validType} of ${cleanAmount} for "${project.projectName}" (${project.client.clientName})`,
      metadata: {
        amount: cleanAmount,
        paymentMethod: validMethod,
        transactionRef: cleanRef,
      },
      performedBy: req.user._id,
    });

    const populated = await Payment.findById(payment._id)
      .populate('client', 'clientName contactPerson')
      .populate('project', 'projectName totalAmount totalReceived remainingAmount status')
      .populate('createdBy', 'name')
      .populate('updatedBy', 'name');

    res.status(201).json({ payment: populated, project: updatedProject });
  } catch (err) {
    next(err);
  }
};

export const updatePayment = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      throw new ApiError(400, 'Invalid payment ID.');
    }

    const payment = await Payment.findById(id);
    if (!payment) throw new ApiError(404, 'Payment record not found.');

    if (payment.entryType === 'Refund') {
      throw new ApiError(400, 'Refund entries are immutable. Create a new adjustment entry if needed.');
    }

    const project = await Project.findById(payment.project).populate('client', 'clientName');
    if (!project) throw new ApiError(404, 'Associated project not found.');

    const {
      amount,
      paymentDate,
      paymentMethod,
      transactionRef,
      paymentType,
      notes,
      correctionReason,
      confirmOverpayment = false,
    } = req.body;

    let newAmount = payment.amount;
    let newSignedAmount = payment.signedAmount;
    const amountChanged =
      amount !== undefined && Number(Number(amount).toFixed(2)) !== payment.amount;

    if (amountChanged) {
      const parsed = Number(amount);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        throw new ApiError(400, 'Payment amount must be greater than zero.');
      }
      if (!correctionReason || !String(correctionReason).trim()) {
        throw new ApiError(
          400,
          'A correction reason is required when modifying a payment amount.'
        );
      }

      newAmount = Number(parsed.toFixed(2));
      newSignedAmount = payment.entryType === 'Adjustment' && payment.signedAmount < 0
        ? -newAmount
        : newAmount;

      const { totalReceived } = await getProjectPaymentSummary(project._id);
      const receivedWithoutThis = Number((totalReceived - payment.signedAmount).toFixed(2));
      const newTotalReceived = Number((receivedWithoutThis + newSignedAmount).toFixed(2));

      if (newTotalReceived < 0) {
        throw new ApiError(
          400,
          'This change would make total received for the project negative due to existing refunds.'
        );
      }

      const hasKnownTotal = project.totalAmount !== null && project.totalAmount !== undefined;
      if (hasKnownTotal) {
        const availableBalance = Number((project.totalAmount - receivedWithoutThis).toFixed(2));
        if (newSignedAmount > availableBalance && !confirmOverpayment) {
          return res.status(409).json({
            requiresConfirmation: true,
            code: 'EXCEEDS_BALANCE',
            message: `Updated payment of ${newAmount} exceeds the remaining project balance (${Math.max(
              0,
              availableBalance
            )}). Confirm to apply correction.`,
            projectTotal: project.totalAmount,
            totalReceived: receivedWithoutThis,
            currentBalance: availableBalance,
          });
        }
      }
    }

    const prevAmount = payment.amount;
    const prevSigned = payment.signedAmount;
    const prevType = payment.paymentType;

    payment.amount = newAmount;
    payment.signedAmount = newSignedAmount;
    if (paymentDate !== undefined) {
      const d = parseDateOrNull(paymentDate);
      if (d) payment.paymentDate = d;
    }
    if (paymentMethod !== undefined && PAYMENT_METHODS.includes(paymentMethod)) {
      payment.paymentMethod = paymentMethod;
    }
    if (transactionRef !== undefined) {
      payment.transactionRef = String(transactionRef).trim();
    }
    if (
      paymentType !== undefined &&
      ['Advance', 'Partial Payment', 'Final Payment'].includes(paymentType)
    ) {
      payment.paymentType = paymentType;
    }
    if (notes !== undefined) payment.notes = String(notes).trim();
    payment.updatedBy = req.user._id;

    payment.auditHistory.push({
      action: amountChanged ? 'AMOUNT_CORRECTED' : 'METADATA_UPDATED',
      previousAmount: prevAmount,
      newAmount: payment.amount,
      previousSignedAmount: prevSigned,
      newSignedAmount: payment.signedAmount,
      previousPaymentType: prevType,
      newPaymentType: payment.paymentType,
      reason: correctionReason ? String(correctionReason).trim() : 'Updated payment record',
      changedBy: req.user._id,
    });

    await payment.save();
    const updatedProject = await recalculateProjectPayments(project._id);

    await logActivity({
      entityType: 'Payment',
      entityId: payment._id,
      client: project.client._id,
      action: amountChanged ? 'CORRECTION_APPLIED' : 'UPDATED',
      summary: amountChanged
        ? `Corrected payment on "${project.projectName}" from ${prevAmount} to ${payment.amount} (${String(
            correctionReason
          ).trim()})`
        : `Updated payment details for "${project.projectName}"`,
      performedBy: req.user._id,
    });

    const populated = await Payment.findById(payment._id)
      .populate('client', 'clientName contactPerson')
      .populate('project', 'projectName totalAmount totalReceived remainingAmount status')
      .populate('createdBy', 'name')
      .populate('updatedBy', 'name')
      .populate('auditHistory.changedBy', 'name');

    res.json({ payment: populated, project: updatedProject });
  } catch (err) {
    next(err);
  }
};

export const createRefund = async (req, res, next) => {
  try {
    const {
      project: projectId,
      relatedPayment: relatedPaymentId,
      amount,
      paymentDate,
      paymentMethod,
      transactionRef,
      reason,
      notes,
    } = req.body;

    if (!reason || !String(reason).trim()) {
      throw new ApiError(400, 'A reason is required when issuing a refund.');
    }

    const parsedAmount = Number(amount);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      throw new ApiError(400, 'Refund amount must be greater than zero.');
    }
    const cleanAmount = Number(parsedAmount.toFixed(2));

    let targetProjectId = projectId;
    let relatedPaymentDoc = null;

    if (relatedPaymentId) {
      if (!isValidObjectId(relatedPaymentId)) {
        throw new ApiError(400, 'Invalid related payment ID.');
      }
      relatedPaymentDoc = await Payment.findById(relatedPaymentId);
      if (!relatedPaymentDoc) throw new ApiError(404, 'Related payment not found.');
      targetProjectId = relatedPaymentDoc.project;
    }

    if (!targetProjectId || !isValidObjectId(targetProjectId)) {
      throw new ApiError(400, 'A valid project is required for a refund.');
    }

    const project = await Project.findById(targetProjectId).populate('client', 'clientName');
    if (!project) throw new ApiError(404, 'Project not found.');

    const { totalReceived } = await getProjectPaymentSummary(project._id);
    if (cleanAmount > totalReceived) {
      throw new ApiError(
        400,
        `Refund amount (${cleanAmount}) cannot exceed total received (${totalReceived}) for this project.`
      );
    }

    const refund = await Payment.create({
      client: project.client._id,
      project: project._id,
      entryType: 'Refund',
      amount: cleanAmount,
      signedAmount: -cleanAmount,
      paymentDate: parseDateOrNull(paymentDate) || new Date(),
      paymentMethod: PAYMENT_METHODS.includes(paymentMethod) ? paymentMethod : 'Bank Transfer',
      transactionRef: transactionRef ? String(transactionRef).trim() : '',
      paymentType: 'Refund',
      notes: notes ? String(notes).trim() : '',
      adjustmentReason: String(reason).trim(),
      relatedPayment: relatedPaymentDoc?._id || null,
      auditHistory: [
        {
          action: 'REFUND_ISSUED',
          newAmount: cleanAmount,
          newSignedAmount: -cleanAmount,
          newPaymentType: 'Refund',
          reason: String(reason).trim(),
          changedBy: req.user._id,
        },
      ],
      createdBy: req.user._id,
      updatedBy: req.user._id,
    });

    const updatedProject = await recalculateProjectPayments(project._id);

    await logActivity({
      entityType: 'Payment',
      entityId: refund._id,
      client: project.client._id,
      action: 'REFUND_ISSUED',
      summary: `Issued refund of ${cleanAmount} for "${project.projectName}" (${String(reason).trim()})`,
      performedBy: req.user._id,
    });

    const populated = await Payment.findById(refund._id)
      .populate('client', 'clientName contactPerson')
      .populate('project', 'projectName totalAmount totalReceived remainingAmount status')
      .populate('createdBy', 'name')
      .populate('updatedBy', 'name');

    res.status(201).json({ payment: populated, project: updatedProject });
  } catch (err) {
    next(err);
  }
};

export const deletePayment = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      throw new ApiError(400, 'Invalid payment ID.');
    }

    const payment = await Payment.findById(id).populate('project', 'projectName');
    if (!payment) throw new ApiError(404, 'Payment record not found.');

    const { totalReceived } = await getProjectPaymentSummary(payment.project._id);
    if (totalReceived - payment.signedAmount < 0) {
      throw new ApiError(
        400,
        'Cannot delete this payment because existing refunds depend on it (total received would become negative).'
      );
    }

    await Payment.deleteOne({ _id: id });
    const updatedProject = await recalculateProjectPayments(payment.project._id);

    await logActivity({
      entityType: 'Payment',
      entityId: payment._id,
      client: payment.client,
      action: 'DELETED',
      summary: `Deleted ${payment.paymentType} record (${payment.amount}) from "${payment.project.projectName}"`,
      performedBy: req.user._id,
    });

    res.json({
      message: 'Payment record deleted.',
      project: updatedProject,
    });
  } catch (err) {
    next(err);
  }
};
