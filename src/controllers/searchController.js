import Client from '../models/Client.js';
import Lead from '../models/Lead.js';
import Project from '../models/Project.js';
import Payment from '../models/Payment.js';
import { escapeRegex } from '../utils/validators.js';

export const globalSearch = async (req, res, next) => {
  try {
    const q = String(req.query.q || '').trim();
    if (!q || q.length < 2) {
      return res.json({ clients: [], leads: [], projects: [], payments: [] });
    }

    const rx = new RegExp(escapeRegex(q), 'i');

    const [clients, leads, projects, payments] = await Promise.all([
      Client.find({
        $or: [
          { clientName: rx },
          { contactPerson: rx },
          { phone: rx },
          { whatsapp: rx },
          { email: rx },
        ],
      })
        .select('clientName contactPerson phone email status')
        .limit(6),
      Lead.find({
        $or: [
          { clientName: rx },
          { contactPerson: rx },
          { phone: rx },
          { email: rx },
          { interestedService: rx },
        ],
      })
        .select('clientName contactPerson phone email leadStatus nextFollowUpDate')
        .limit(6),
      Project.find({
        $or: [{ projectName: rx }, { projectType: rx }],
      })
        .populate('client', 'clientName')
        .select('projectName status totalAmount remainingAmount client')
        .limit(6),
      Payment.find({
        $or: [{ transactionRef: rx }, { notes: rx }],
      })
        .populate('client', 'clientName')
        .populate('project', 'projectName')
        .select('amount signedAmount paymentType paymentDate transactionRef client project')
        .limit(5),
    ]);

    res.json({ clients, leads, projects, payments });
  } catch (err) {
    next(err);
  }
};
