import Project, {
  CONFIRMATION_STATUSES,
  PROJECT_PAYMENT_STATUSES,
  PROJECT_STATUSES,
} from '../models/Project.js';
import Client from '../models/Client.js';
import Payment, { PAYMENT_METHODS } from '../models/Payment.js';
import Activity from '../models/Activity.js';
import { ApiError } from '../middleware/errorHandler.js';
import { logActivity } from '../utils/activityLogger.js';
import { recalculateProjectPayments } from '../utils/paymentCalculator.js';
import {
  escapeRegex,
  isValidObjectId,
  parseDateOrNull,
  parseNonNegativeNumber,
  parsePagination,
} from '../utils/validators.js';

const parseNullableNonNegative = (val) => {
  if (val === undefined || val === null || val === '') return null;
  return parseNonNegativeNumber(val, null);
};

export const getProjects = async (req, res, next) => {
  try {
    const { page, limit, skip } = parsePagination(req.query);
    const { search, status, clientId, pendingOnly, confirmationStatus, paymentStatus } = req.query;

    const filter = {};
    if (status && PROJECT_STATUSES.includes(status)) {
      filter.status = status;
    }
    if (confirmationStatus && CONFIRMATION_STATUSES.includes(confirmationStatus)) {
      filter.confirmationStatus = confirmationStatus;
    }
    if (paymentStatus && PROJECT_PAYMENT_STATUSES.includes(paymentStatus)) {
      filter.paymentStatus = paymentStatus;
    }
    if (clientId) {
      if (!isValidObjectId(clientId)) throw new ApiError(400, 'Invalid client filter.');
      filter.client = clientId;
    }
    if (pendingOnly === 'true') {
      filter.$or = [
        { totalAmount: { $ne: null }, remainingAmount: { $gt: 0 } },
        { paymentStatus: { $in: ['Payment Not Received', 'Advance Not Received'] } },
      ];
      if (!filter.status) {
        filter.status = { $ne: 'Cancelled' };
      }
    }

    if (search && String(search).trim()) {
      const rx = new RegExp(escapeRegex(String(search).trim()), 'i');
      const matchingClients = await Client.find({
        $or: [{ clientName: rx }, { contactPerson: rx }, { phone: rx }],
      }).distinct('_id');

      const searchOr = [
        { projectName: rx },
        { projectType: rx },
        { client: { $in: matchingClients } },
      ];
      if (filter.$or) {
        filter.$and = [{ $or: filter.$or }, { $or: searchOr }];
        delete filter.$or;
      } else {
        filter.$or = searchOr;
      }
    }

    const [projects, total] = await Promise.all([
      Project.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate('client', 'clientName contactPerson status')
        .populate('createdBy', 'name')
        .populate('updatedBy', 'name'),
      Project.countDocuments(filter),
    ]);

    res.json({
      projects,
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

export const createProject = async (req, res, next) => {
  try {
    const {
      projectName,
      client: clientId,
      description,
      projectType,
      confirmationStatus,
      paymentStatus,
      startDate,
      expectedCompletionDate,
      actualCompletionDate,
      totalAmount,
      advanceAmount,
      recordAdvancePayment = true,
      advancePaymentMethod = 'Bank Transfer',
      advanceTransactionRef = '',
      status,
      notes,
    } = req.body;

    if (!projectName || !String(projectName).trim()) {
      throw new ApiError(400, 'Project name is required.');
    }
    if (!clientId || !isValidObjectId(clientId)) {
      throw new ApiError(400, 'A valid client is required.');
    }

    const clientDoc = await Client.findById(clientId);
    if (!clientDoc) throw new ApiError(404, 'Selected client does not exist.');

    const hasTotalInput = totalAmount !== undefined && totalAmount !== null && totalAmount !== '';
    const parsedTotal = hasTotalInput ? parseNonNegativeNumber(totalAmount, null) : null;
    if (hasTotalInput && parsedTotal === null) {
      throw new ApiError(400, 'Total project amount must be a valid non-negative number.');
    }

    const hasAdvanceInput =
      advanceAmount !== undefined && advanceAmount !== null && advanceAmount !== '';
    const parsedAdvance = hasAdvanceInput ? parseNonNegativeNumber(advanceAmount, null) : null;
    if (hasAdvanceInput && parsedAdvance === null) {
      throw new ApiError(400, 'Advance amount must be a valid non-negative number.');
    }
    if (parsedTotal !== null && parsedAdvance !== null && parsedAdvance > parsedTotal) {
      throw new ApiError(400, 'Advance amount cannot exceed total project amount.');
    }

    const validStatus = PROJECT_STATUSES.includes(status) ? status : 'Not Started';
    const validConfirmation = CONFIRMATION_STATUSES.includes(confirmationStatus)
      ? confirmationStatus
      : 'Not Specified';
    const validPaymentStatus = PROJECT_PAYMENT_STATUSES.includes(paymentStatus)
      ? paymentStatus
      : parsedTotal !== null
      ? 'Payment Not Received'
      : 'Not Specified';

    const project = await Project.create({
      projectName: String(projectName).trim(),
      client: clientDoc._id,
      description: description ? String(description).trim() : '',
      projectType: projectType ? String(projectType).trim() : '',
      confirmationStatus: validConfirmation,
      paymentStatus: validPaymentStatus,
      startDate: parseDateOrNull(startDate),
      expectedCompletionDate: parseDateOrNull(expectedCompletionDate),
      actualCompletionDate:
        parseDateOrNull(actualCompletionDate) ||
        (validStatus === 'Completed' ? new Date() : null),
      totalAmount: parsedTotal,
      advanceAmount: parsedAdvance,
      totalReceived: parsedTotal !== null ? 0 : parsedAdvance === 0 ? 0 : null,
      remainingAmount: parsedTotal,
      status: validStatus,
      notes: notes ? String(notes).trim() : '',
      createdBy: req.user._id,
      updatedBy: req.user._id,
    });

    if (parsedAdvance !== null && parsedAdvance > 0 && recordAdvancePayment !== false) {
      await Payment.create({
        client: clientDoc._id,
        project: project._id,
        entryType: 'Payment',
        amount: parsedAdvance,
        signedAmount: parsedAdvance,
        paymentDate: parseDateOrNull(startDate) || new Date(),
        paymentMethod: PAYMENT_METHODS.includes(advancePaymentMethod)
          ? advancePaymentMethod
          : 'Bank Transfer',
        transactionRef: advanceTransactionRef ? String(advanceTransactionRef).trim() : '',
        paymentType: 'Advance',
        notes: 'Initial advance recorded with project creation',
        createdBy: req.user._id,
        updatedBy: req.user._id,
      });

      await recalculateProjectPayments(project._id);
    }

    await logActivity({
      entityType: 'Project',
      entityId: project._id,
      client: clientDoc._id,
      action: 'CREATED',
      summary: `Created project "${project.projectName}" for "${clientDoc.clientName}"`,
      metadata: { totalAmount: parsedTotal, advanceAmount: parsedAdvance },
      performedBy: req.user._id,
    });

    const populated = await Project.findById(project._id)
      .populate('client', 'clientName contactPerson status')
      .populate('createdBy', 'name')
      .populate('updatedBy', 'name');

    res.status(201).json({ project: populated });
  } catch (err) {
    next(err);
  }
};

export const getProjectById = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      throw new ApiError(400, 'Invalid project ID.');
    }

    const project = await Project.findById(id)
      .populate('client', 'clientName contactPerson phone email status')
      .populate('createdBy', 'name')
      .populate('updatedBy', 'name');

    if (!project) throw new ApiError(404, 'Project not found.');

    const [payments, activities] = await Promise.all([
      Payment.find({ project: id })
        .sort({ paymentDate: -1, createdAt: -1 })
        .populate('createdBy', 'name')
        .populate('updatedBy', 'name'),
      Activity.find({ entityType: 'Project', entityId: id })
        .sort({ createdAt: -1 })
        .limit(30)
        .populate('performedBy', 'name'),
    ]);

    res.json({ project, payments, activities });
  } catch (err) {
    next(err);
  }
};

export const updateProject = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      throw new ApiError(400, 'Invalid project ID.');
    }

    const project = await Project.findById(id).populate('client', 'clientName');
    if (!project) throw new ApiError(404, 'Project not found.');

    const {
      projectName,
      client: clientId,
      description,
      projectType,
      confirmationStatus,
      paymentStatus,
      startDate,
      expectedCompletionDate,
      actualCompletionDate,
      totalAmount,
      advanceAmount,
      status,
      notes,
    } = req.body;

    if (projectName !== undefined && !String(projectName).trim()) {
      throw new ApiError(400, 'Project name cannot be empty.');
    }

    if (clientId !== undefined && String(clientId) !== String(project.client._id)) {
      if (!isValidObjectId(clientId)) throw new ApiError(400, 'Invalid client ID.');
      const newClient = await Client.findById(clientId);
      if (!newClient) throw new ApiError(404, 'Target client not found.');
      project.client = newClient._id;
      await Payment.updateMany({ project: project._id }, { $set: { client: newClient._id } });
    }

    const prevStatus = project.status;

    if (projectName !== undefined) project.projectName = String(projectName).trim();
    if (description !== undefined) project.description = String(description).trim();
    if (projectType !== undefined) project.projectType = String(projectType).trim();
    if (confirmationStatus !== undefined && CONFIRMATION_STATUSES.includes(confirmationStatus)) {
      project.confirmationStatus = confirmationStatus;
    }
    if (paymentStatus !== undefined && PROJECT_PAYMENT_STATUSES.includes(paymentStatus)) {
      project.paymentStatus = paymentStatus;
    }
    if (startDate !== undefined) project.startDate = parseDateOrNull(startDate);
    if (expectedCompletionDate !== undefined) {
      project.expectedCompletionDate = parseDateOrNull(expectedCompletionDate);
    }
    if (actualCompletionDate !== undefined) {
      project.actualCompletionDate = parseDateOrNull(actualCompletionDate);
    }

    if (totalAmount !== undefined) {
      const hasVal = totalAmount !== null && totalAmount !== '';
      const parsedTotal = parseNullableNonNegative(totalAmount);
      if (hasVal && parsedTotal === null) {
        throw new ApiError(400, 'Total project amount must be a valid non-negative number.');
      }
      project.totalAmount = parsedTotal;
    }
    if (advanceAmount !== undefined) {
      const hasAdv = advanceAmount !== null && advanceAmount !== '';
      const parsedAdv = parseNullableNonNegative(advanceAmount);
      if (hasAdv && parsedAdv === null) {
        throw new ApiError(400, 'Advance amount must be a valid non-negative number.');
      }
      project.advanceAmount = parsedAdv;
    }

    if (status !== undefined && PROJECT_STATUSES.includes(status)) {
      project.status = status;
      if (status === 'Completed' && !project.actualCompletionDate && actualCompletionDate === undefined) {
        project.actualCompletionDate = new Date();
      }
    }

    if (notes !== undefined) project.notes = String(notes).trim();
    project.updatedBy = req.user._id;

    await project.save();
    await recalculateProjectPayments(project._id);

    await logActivity({
      entityType: 'Project',
      entityId: project._id,
      client: project.client._id || project.client,
      action: prevStatus !== project.status ? 'STATUS_CHANGED' : 'UPDATED',
      summary:
        prevStatus !== project.status
          ? `Updated project "${project.projectName}" status to ${project.status}`
          : `Updated project "${project.projectName}"`,
      performedBy: req.user._id,
    });

    const populated = await Project.findById(project._id)
      .populate('client', 'clientName contactPerson status')
      .populate('createdBy', 'name')
      .populate('updatedBy', 'name');

    res.json({ project: populated });
  } catch (err) {
    next(err);
  }
};

export const deleteProject = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      throw new ApiError(400, 'Invalid project ID.');
    }

    const project = await Project.findById(id).populate('client', 'clientName');
    if (!project) throw new ApiError(404, 'Project not found.');

    const paymentCount = await Payment.countDocuments({ project: id });
    if (paymentCount > 0 && req.query.cascade !== 'true') {
      return res.status(409).json({
        requiresCascade: true,
        paymentCount,
        message: `Project "${project.projectName}" has ${paymentCount} payment record(s). Confirm deletion to remove the project and its payment history.`,
      });
    }

    await Promise.all([
      Payment.deleteMany({ project: id }),
      Project.deleteOne({ _id: id }),
    ]);

    await logActivity({
      entityType: 'Project',
      entityId: project._id,
      client: project.client?._id || null,
      action: 'DELETED',
      summary: `Deleted project "${project.projectName}"`,
      performedBy: req.user._id,
    });

    res.json({ message: `Project "${project.projectName}" deleted successfully.` });
  } catch (err) {
    next(err);
  }
};
