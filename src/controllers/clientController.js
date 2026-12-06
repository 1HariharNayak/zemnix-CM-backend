import Client, { CLIENT_SOURCES, CLIENT_STATUSES } from '../models/Client.js';
import Project from '../models/Project.js';
import Payment from '../models/Payment.js';
import Activity from '../models/Activity.js';
import Lead from '../models/Lead.js';
import { ApiError } from '../middleware/errorHandler.js';
import { logActivity } from '../utils/activityLogger.js';
import {
  escapeRegex,
  isValidEmail,
  isValidObjectId,
  parsePagination,
} from '../utils/validators.js';

export const getClients = async (req, res, next) => {
  try {
    const { page, limit, skip } = parsePagination(req.query);
    const { search, status, source, pendingOnly } = req.query;

    const filter = {};
    if (status && CLIENT_STATUSES.includes(status)) {
      filter.status = status;
    }
    if (source && CLIENT_SOURCES.includes(source)) {
      filter.clientSource = source;
    }
    if (search && String(search).trim()) {
      const rx = new RegExp(escapeRegex(String(search).trim()), 'i');
      filter.$or = [
        { clientName: rx },
        { contactPerson: rx },
        { phone: rx },
        { whatsapp: rx },
        { email: rx },
        { businessType: rx },
      ];
    }

    if (pendingOnly === 'true') {
      const pendingClientIds = await Project.distinct('client', {
        status: { $ne: 'Cancelled' },
        $or: [
          { totalAmount: { $ne: null }, remainingAmount: { $gt: 0 } },
          { paymentStatus: { $in: ['Payment Not Received', 'Advance Not Received'] } },
        ],
      });
      filter._id = { $in: pendingClientIds };
    }

    const [clients, total] = await Promise.all([
      Client.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate('createdBy', 'name')
        .populate('updatedBy', 'name')
        .lean(),
      Client.countDocuments(filter),
    ]);

    const clientIds = clients.map((c) => c._id);
    const projectStats = clientIds.length
      ? await Project.aggregate([
          { $match: { client: { $in: clientIds } } },
          {
            $group: {
              _id: '$client',
              projectCount: { $sum: 1 },
              ongoingCount: {
                $sum: { $cond: [{ $eq: ['$status', 'Ongoing'] }, 1, 0] },
              },
              knownValueCount: {
                $sum: {
                  $cond: [
                    { $and: [{ $ne: ['$status', 'Cancelled'] }, { $ne: ['$totalAmount', null] }] },
                    1,
                    0,
                  ],
                },
              },
              knownReceivedCount: {
                $sum: {
                  $cond: [{ $ne: ['$totalReceived', null] }, 1, 0],
                },
              },
              totalValue: {
                $sum: {
                  $cond: [
                    { $and: [{ $ne: ['$status', 'Cancelled'] }, { $ne: ['$totalAmount', null] }] },
                    '$totalAmount',
                    0,
                  ],
                },
              },
              totalReceived: {
                $sum: { $ifNull: ['$totalReceived', 0] },
              },
              totalOutstanding: {
                $sum: {
                  $cond: [
                    {
                      $and: [
                        { $ne: ['$status', 'Cancelled'] },
                        { $ne: ['$totalAmount', null] },
                        { $gt: ['$remainingAmount', 0] },
                      ],
                    },
                    '$remainingAmount',
                    0,
                  ],
                },
              },
            },
          },
        ])
      : [];

    const statsMap = new Map(projectStats.map((s) => [String(s._id), s]));

    const enrichedClients = clients.map((c) => {
      const s = statsMap.get(String(c._id));
      const hasKnownValue = (s?.knownValueCount || 0) > 0;
      const hasKnownReceived = (s?.knownReceivedCount || 0) > 0;
      return {
        ...c,
        projectCount: s?.projectCount || 0,
        ongoingCount: s?.ongoingCount || 0,
        totalValue: hasKnownValue ? Number((s.totalValue || 0).toFixed(2)) : null,
        totalReceived: hasKnownReceived ? Number((s.totalReceived || 0).toFixed(2)) : null,
        totalOutstanding: hasKnownValue ? Number((s.totalOutstanding || 0).toFixed(2)) : null,
      };
    });

    res.json({
      clients: enrichedClients,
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

export const createClient = async (req, res, next) => {
  try {
    const {
      clientName,
      contactPerson,
      phone,
      whatsapp,
      email,
      businessAddress,
      businessType,
      clientSource,
      notes,
      status,
    } = req.body;

    if (!clientName || !String(clientName).trim()) {
      throw new ApiError(400, 'Client / Company name is required.');
    }
    if (!isValidEmail(email)) {
      throw new ApiError(400, 'Please enter a valid email address.');
    }

    const client = await Client.create({
      clientName: String(clientName).trim(),
      contactPerson: contactPerson ? String(contactPerson).trim() : '',
      phone: phone ? String(phone).trim() : '',
      whatsapp: whatsapp ? String(whatsapp).trim() : '',
      email: email ? String(email).trim().toLowerCase() : '',
      businessAddress: businessAddress ? String(businessAddress).trim() : '',
      businessType: businessType ? String(businessType).trim() : '',
      clientSource: CLIENT_SOURCES.includes(clientSource) ? clientSource : 'Direct Contact',
      notes: notes ? String(notes).trim() : '',
      status: CLIENT_STATUSES.includes(status) ? status : 'Active',
      createdBy: req.user._id,
      updatedBy: req.user._id,
    });

    await logActivity({
      entityType: 'Client',
      entityId: client._id,
      client: client._id,
      action: 'CREATED',
      summary: `Added new client "${client.clientName}"`,
      performedBy: req.user._id,
    });

    const populated = await Client.findById(client._id)
      .populate('createdBy', 'name')
      .populate('updatedBy', 'name');

    res.status(201).json({ client: populated });
  } catch (err) {
    next(err);
  }
};

export const getClientById = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      throw new ApiError(400, 'Invalid client ID.');
    }

    const client = await Client.findById(id)
      .populate('createdBy', 'name')
      .populate('updatedBy', 'name')
      .populate('convertedFromLead', 'leadStatus leadSource estimatedValue createdAt');

    if (!client) {
      throw new ApiError(404, 'Client not found.');
    }

    const [projects, payments, activities] = await Promise.all([
      Project.find({ client: id })
        .sort({ createdAt: -1 })
        .populate('createdBy', 'name')
        .populate('updatedBy', 'name'),
      Payment.find({ client: id })
        .sort({ paymentDate: -1, createdAt: -1 })
        .populate('project', 'projectName status')
        .populate('createdBy', 'name'),
      Activity.find({
        $or: [{ client: id }, { entityType: 'Client', entityId: id }],
      })
        .sort({ createdAt: -1 })
        .limit(50)
        .populate('performedBy', 'name'),
    ]);

    const ongoingProjects = projects.filter((p) => p.status === 'Ongoing');
    const completedProjects = projects.filter((p) => p.status === 'Completed');

    const nonCancelled = projects.filter((p) => p.status !== 'Cancelled');
    const knownTotalProjects = nonCancelled.filter(
      (p) => p.totalAmount !== null && p.totalAmount !== undefined
    );
    const knownReceivedProjects = projects.filter(
      (p) => p.totalReceived !== null && p.totalReceived !== undefined
    );

    const totalProjectValue = knownTotalProjects.length
      ? Number(
          knownTotalProjects.reduce((sum, p) => sum + p.totalAmount, 0).toFixed(2)
        )
      : null;

    const totalPaymentReceived =
      payments.length > 0
        ? Number(payments.reduce((sum, pay) => sum + (pay.signedAmount || 0), 0).toFixed(2))
        : knownReceivedProjects.length > 0
        ? Number(knownReceivedProjects.reduce((sum, p) => sum + p.totalReceived, 0).toFixed(2))
        : null;

    const totalOutstandingPayment = knownTotalProjects.length
      ? Number(
          knownTotalProjects
            .reduce((sum, p) => sum + Math.max(0, p.remainingAmount || 0), 0)
            .toFixed(2)
        )
      : null;

    res.json({
      client,
      projects,
      ongoingProjects,
      completedProjects,
      payments,
      activities,
      summary: {
        totalProjects: projects.length,
        ongoingCount: ongoingProjects.length,
        completedCount: completedProjects.length,
        totalProjectValue,
        totalPaymentReceived,
        totalOutstandingPayment,
      },
    });
  } catch (err) {
    next(err);
  }
};

export const updateClient = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      throw new ApiError(400, 'Invalid client ID.');
    }

    const client = await Client.findById(id);
    if (!client) throw new ApiError(404, 'Client not found.');

    const {
      clientName,
      contactPerson,
      phone,
      whatsapp,
      email,
      businessAddress,
      businessType,
      clientSource,
      notes,
      status,
    } = req.body;

    if (clientName !== undefined && !String(clientName).trim()) {
      throw new ApiError(400, 'Client / Company name cannot be empty.');
    }
    if (email !== undefined && !isValidEmail(email)) {
      throw new ApiError(400, 'Please enter a valid email address.');
    }

    const previousStatus = client.status;

    if (clientName !== undefined) client.clientName = String(clientName).trim();
    if (contactPerson !== undefined) client.contactPerson = String(contactPerson).trim();
    if (phone !== undefined) client.phone = String(phone).trim();
    if (whatsapp !== undefined) client.whatsapp = String(whatsapp).trim();
    if (email !== undefined) client.email = String(email).trim().toLowerCase();
    if (businessAddress !== undefined) client.businessAddress = String(businessAddress).trim();
    if (businessType !== undefined) client.businessType = String(businessType).trim();
    if (clientSource !== undefined && CLIENT_SOURCES.includes(clientSource)) {
      client.clientSource = clientSource;
    }
    if (notes !== undefined) client.notes = String(notes).trim();
    if (status !== undefined && CLIENT_STATUSES.includes(status)) {
      client.status = status;
    }
    client.updatedBy = req.user._id;

    await client.save();

    await logActivity({
      entityType: 'Client',
      entityId: client._id,
      client: client._id,
      action: previousStatus !== client.status ? 'STATUS_CHANGED' : 'UPDATED',
      summary:
        previousStatus !== client.status
          ? `Updated "${client.clientName}" status to ${client.status}`
          : `Updated client details for "${client.clientName}"`,
      performedBy: req.user._id,
    });

    const populated = await Client.findById(client._id)
      .populate('createdBy', 'name')
      .populate('updatedBy', 'name');

    res.json({ client: populated });
  } catch (err) {
    next(err);
  }
};

export const deleteClient = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      throw new ApiError(400, 'Invalid client ID.');
    }

    const client = await Client.findById(id);
    if (!client) throw new ApiError(404, 'Client not found.');

    const projectCount = await Project.countDocuments({ client: id });
    const paymentCount = await Payment.countDocuments({ client: id });

    if ((projectCount > 0 || paymentCount > 0) && req.query.cascade !== 'true') {
      return res.status(409).json({
        requiresCascade: true,
        projectCount,
        paymentCount,
        message: `Client "${client.clientName}" has ${projectCount} project(s) and ${paymentCount} payment record(s). Confirm deletion to remove all associated records.`,
      });
    }

    await Promise.all([
      Payment.deleteMany({ client: id }),
      Project.deleteMany({ client: id }),
      Lead.updateMany(
        { convertedClient: id },
        { $set: { convertedClient: null } }
      ),
      Client.deleteOne({ _id: id }),
    ]);

    await logActivity({
      entityType: 'Client',
      entityId: client._id,
      action: 'DELETED',
      summary: `Deleted client "${client.clientName}"${projectCount ? ` along with ${projectCount} project(s)` : ''}`,
      performedBy: req.user._id,
    });

    res.json({ message: `Client "${client.clientName}" deleted successfully.` });
  } catch (err) {
    next(err);
  }
};
