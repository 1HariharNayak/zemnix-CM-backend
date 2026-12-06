import Lead, { LEAD_STATUSES } from '../models/Lead.js';
import Client, { CLIENT_SOURCES } from '../models/Client.js';
import { ApiError } from '../middleware/errorHandler.js';
import { logActivity } from '../utils/activityLogger.js';
import {
  escapeRegex,
  isValidEmail,
  isValidObjectId,
  parseDateOrNull,
  parseNonNegativeNumber,
  parsePagination,
} from '../utils/validators.js';

export const getLeads = async (req, res, next) => {
  try {
    const { page, limit, skip } = parsePagination(req.query);
    const { search, leadStatus, leadSource, followUpFilter } = req.query;

    const filter = {};
    if (leadStatus && LEAD_STATUSES.includes(leadStatus)) {
      filter.leadStatus = leadStatus;
    }
    if (leadSource && CLIENT_SOURCES.includes(leadSource)) {
      filter.leadSource = leadSource;
    }
    if (followUpFilter === 'upcoming') {
      const startOfToday = new Date();
      startOfToday.setHours(0, 0, 0, 0);
      filter.nextFollowUpDate = { $gte: startOfToday };
      filter.leadStatus = filter.leadStatus || { $nin: ['Converted', 'Lost'] };
    } else if (followUpFilter === 'overdue') {
      const startOfToday = new Date();
      startOfToday.setHours(0, 0, 0, 0);
      filter.nextFollowUpDate = { $lt: startOfToday, $ne: null };
      filter.leadStatus = filter.leadStatus || { $nin: ['Converted', 'Lost'] };
    }

    if (search && String(search).trim()) {
      const rx = new RegExp(escapeRegex(String(search).trim()), 'i');
      filter.$or = [
        { clientName: rx },
        { contactPerson: rx },
        { phone: rx },
        { email: rx },
        { interestedService: rx },
        { businessType: rx },
      ];
    }

    const [leads, total] = await Promise.all([
      Lead.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate('createdBy', 'name')
        .populate('updatedBy', 'name')
        .populate('convertedClient', 'clientName status'),
      Lead.countDocuments(filter),
    ]);

    res.json({
      leads,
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

export const createLead = async (req, res, next) => {
  try {
    const {
      clientName,
      contactPerson,
      phone,
      email,
      businessType,
      interestedService,
      estimatedValue,
      leadSource,
      leadStatus,
      nextFollowUpDate,
      notes,
    } = req.body;

    if (!clientName || !String(clientName).trim()) {
      throw new ApiError(400, 'Client / Company name is required.');
    }
    if (!contactPerson || !String(contactPerson).trim()) {
      throw new ApiError(400, 'Contact person is required.');
    }
    if (!phone || !String(phone).trim()) {
      throw new ApiError(400, 'Phone number is required.');
    }
    if (!isValidEmail(email)) {
      throw new ApiError(400, 'Please enter a valid email address.');
    }

    const parsedEstimatedValue = parseNonNegativeNumber(estimatedValue, 0);
    if (parsedEstimatedValue === null) {
      throw new ApiError(400, 'Estimated project value must be a non-negative number.');
    }

    const validStatus =
      leadStatus && LEAD_STATUSES.includes(leadStatus) && leadStatus !== 'Converted'
        ? leadStatus
        : 'New';

    const parsedFollowUp = parseDateOrNull(nextFollowUpDate);

    const lead = await Lead.create({
      clientName: String(clientName).trim(),
      contactPerson: String(contactPerson).trim(),
      phone: String(phone).trim(),
      email: email ? String(email).trim().toLowerCase() : '',
      businessType: businessType ? String(businessType).trim() : '',
      interestedService: interestedService ? String(interestedService).trim() : '',
      estimatedValue: parsedEstimatedValue,
      leadSource: CLIENT_SOURCES.includes(leadSource) ? leadSource : 'Direct Contact',
      leadStatus: validStatus,
      nextFollowUpDate: parsedFollowUp,
      notes: notes ? String(notes).trim() : '',
      history: [
        {
          action: 'Lead Created',
          status: validStatus,
          note: notes ? String(notes).trim() : 'Initial lead entry created',
          followUpDate: parsedFollowUp,
          changedBy: req.user._id,
        },
      ],
      createdBy: req.user._id,
      updatedBy: req.user._id,
    });

    await logActivity({
      entityType: 'Lead',
      entityId: lead._id,
      action: 'CREATED',
      summary: `Added potential client "${lead.clientName}" (${lead.leadStatus})`,
      performedBy: req.user._id,
    });

    const populated = await Lead.findById(lead._id)
      .populate('createdBy', 'name')
      .populate('updatedBy', 'name')
      .populate('history.changedBy', 'name');

    res.status(201).json({ lead: populated });
  } catch (err) {
    next(err);
  }
};

export const getLeadById = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      throw new ApiError(400, 'Invalid lead ID.');
    }

    const lead = await Lead.findById(id)
      .populate('createdBy', 'name')
      .populate('updatedBy', 'name')
      .populate('convertedClient', 'clientName status phone email')
      .populate('history.changedBy', 'name');

    if (!lead) throw new ApiError(404, 'Lead not found.');
    res.json({ lead });
  } catch (err) {
    next(err);
  }
};

export const updateLead = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      throw new ApiError(400, 'Invalid lead ID.');
    }

    const lead = await Lead.findById(id);
    if (!lead) throw new ApiError(404, 'Lead not found.');

    const {
      clientName,
      contactPerson,
      phone,
      email,
      businessType,
      interestedService,
      estimatedValue,
      leadSource,
      leadStatus,
      nextFollowUpDate,
      notes,
      historyNote,
    } = req.body;

    if (clientName !== undefined && !String(clientName).trim()) {
      throw new ApiError(400, 'Client / Company name cannot be empty.');
    }
    if (contactPerson !== undefined && !String(contactPerson).trim()) {
      throw new ApiError(400, 'Contact person cannot be empty.');
    }
    if (phone !== undefined && !String(phone).trim()) {
      throw new ApiError(400, 'Phone number cannot be empty.');
    }
    if (email !== undefined && !isValidEmail(email)) {
      throw new ApiError(400, 'Please enter a valid email address.');
    }

    if (leadStatus === 'Converted' && !lead.convertedClient) {
      throw new ApiError(
        400,
        'Use the Convert to Client action to convert this lead without creating duplicates.'
      );
    }

    const prevStatus = lead.leadStatus;
    const prevFollowUp = lead.nextFollowUpDate ? lead.nextFollowUpDate.toISOString() : null;

    if (clientName !== undefined) lead.clientName = String(clientName).trim();
    if (contactPerson !== undefined) lead.contactPerson = String(contactPerson).trim();
    if (phone !== undefined) lead.phone = String(phone).trim();
    if (email !== undefined) lead.email = String(email).trim().toLowerCase();
    if (businessType !== undefined) lead.businessType = String(businessType).trim();
    if (interestedService !== undefined) lead.interestedService = String(interestedService).trim();

    if (estimatedValue !== undefined) {
      const parsedVal = parseNonNegativeNumber(estimatedValue, 0);
      if (parsedVal === null) {
        throw new ApiError(400, 'Estimated project value must be a non-negative number.');
      }
      lead.estimatedValue = parsedVal;
    }

    if (leadSource !== undefined && CLIENT_SOURCES.includes(leadSource)) {
      lead.leadSource = leadSource;
    }
    if (leadStatus !== undefined && LEAD_STATUSES.includes(leadStatus)) {
      if (lead.convertedClient && leadStatus !== 'Converted') {
        throw new ApiError(400, 'Converted leads must remain in Converted status.');
      }
      lead.leadStatus = leadStatus;
    }
    if (nextFollowUpDate !== undefined) {
      lead.nextFollowUpDate = parseDateOrNull(nextFollowUpDate);
    }
    if (notes !== undefined) lead.notes = String(notes).trim();

    const newFollowUp = lead.nextFollowUpDate ? lead.nextFollowUpDate.toISOString() : null;
    const statusChanged = prevStatus !== lead.leadStatus;
    const followUpChanged = prevFollowUp !== newFollowUp;

    if (statusChanged || followUpChanged || (historyNote && String(historyNote).trim())) {
      const actionParts = [];
      if (statusChanged) actionParts.push(`Status: ${prevStatus} → ${lead.leadStatus}`);
      if (followUpChanged) {
        actionParts.push(
          lead.nextFollowUpDate
            ? `Follow-up scheduled for ${lead.nextFollowUpDate.toISOString().slice(0, 10)}`
            : 'Follow-up cleared'
        );
      }
      if (!actionParts.length) actionParts.push('Lead Updated');

      lead.history.push({
        action: actionParts.join(' | '),
        status: lead.leadStatus,
        note: historyNote ? String(historyNote).trim() : '',
        followUpDate: lead.nextFollowUpDate,
        changedBy: req.user._id,
      });
    }

    lead.updatedBy = req.user._id;
    await lead.save();

    await logActivity({
      entityType: 'Lead',
      entityId: lead._id,
      action: statusChanged ? 'STATUS_CHANGED' : 'UPDATED',
      summary: statusChanged
        ? `Moved lead "${lead.clientName}" to ${lead.leadStatus}`
        : `Updated lead "${lead.clientName}"`,
      performedBy: req.user._id,
    });

    const populated = await Lead.findById(lead._id)
      .populate('createdBy', 'name')
      .populate('updatedBy', 'name')
      .populate('convertedClient', 'clientName status')
      .populate('history.changedBy', 'name');

    res.json({ lead: populated });
  } catch (err) {
    next(err);
  }
};

export const convertLeadToClient = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      throw new ApiError(400, 'Invalid lead ID.');
    }

    const lead = await Lead.findById(id);
    if (!lead) throw new ApiError(404, 'Lead not found.');

    // Prevent duplicate conversion
    if (lead.convertedClient) {
      const existingClient = await Client.findById(lead.convertedClient);
      if (existingClient) {
        return res.status(409).json({
          message: 'This lead has already been converted into a client.',
          client: existingClient,
          lead,
        });
      }
    }

    const existingByLeadRef = await Client.findOne({ convertedFromLead: lead._id });
    if (existingByLeadRef) {
      lead.leadStatus = 'Converted';
      lead.convertedClient = existingByLeadRef._id;
      lead.convertedAt = lead.convertedAt || existingByLeadRef.createdAt;
      await lead.save();

      return res.status(409).json({
        message: 'This lead has already been converted into a client.',
        client: existingByLeadRef,
        lead,
      });
    }

    const client = await Client.create({
      clientName: lead.clientName,
      contactPerson: lead.contactPerson,
      phone: lead.phone,
      whatsapp: req.body.whatsapp ? String(req.body.whatsapp).trim() : '',
      email: lead.email || '',
      businessAddress: req.body.businessAddress ? String(req.body.businessAddress).trim() : '',
      businessType: lead.businessType || '',
      clientSource: lead.leadSource || 'Direct Contact',
      notes: lead.notes || '',
      status: 'Active',
      convertedFromLead: lead._id,
      createdBy: req.user._id,
      updatedBy: req.user._id,
    });

    lead.leadStatus = 'Converted';
    lead.convertedClient = client._id;
    lead.convertedAt = new Date();
    lead.updatedBy = req.user._id;
    lead.history.push({
      action: 'Converted to Client',
      status: 'Converted',
      note: `Converted to active client record (${client.clientName})`,
      followUpDate: lead.nextFollowUpDate,
      changedBy: req.user._id,
    });

    await lead.save();

    await logActivity({
      entityType: 'Client',
      entityId: client._id,
      client: client._id,
      action: 'CONVERTED',
      summary: `Converted lead "${lead.clientName}" into an active client`,
      metadata: { leadId: lead._id },
      performedBy: req.user._id,
    });

    const populatedLead = await Lead.findById(lead._id)
      .populate('createdBy', 'name')
      .populate('updatedBy', 'name')
      .populate('convertedClient', 'clientName status')
      .populate('history.changedBy', 'name');

    res.status(201).json({
      client,
      lead: populatedLead,
    });
  } catch (err) {
    next(err);
  }
};

export const deleteLead = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      throw new ApiError(400, 'Invalid lead ID.');
    }

    const lead = await Lead.findById(id);
    if (!lead) throw new ApiError(404, 'Lead not found.');

    await Lead.deleteOne({ _id: id });

    await logActivity({
      entityType: 'Lead',
      entityId: lead._id,
      action: 'DELETED',
      summary: `Deleted lead "${lead.clientName}"`,
      performedBy: req.user._id,
    });

    res.json({ message: `Lead "${lead.clientName}" deleted successfully.` });
  } catch (err) {
    next(err);
  }
};
