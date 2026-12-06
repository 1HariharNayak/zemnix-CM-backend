import 'dotenv/config';
import mongoose from 'mongoose';
import { connectDB } from '../config/db.js';
import { ensureFoundersSeeded } from './seedFounders.js';
import User from '../models/User.js';
import Client from '../models/Client.js';
import Project from '../models/Project.js';
import Activity from '../models/Activity.js';

const INITIAL_ENGAGEMENTS = [
  {
    client: {
      seedKey: 'nua-design',
      clientName: 'Nua Design',
      contactPerson: '',
      phone: '',
      whatsapp: '',
      email: '',
      businessAddress: '',
      businessType: '',
      clientSource: 'Direct Contact',
      status: 'Active',
      notes: 'Project confirmed. Development work is expected to start.',
    },
    project: {
      seedKey: 'nua-design-pms',
      projectName: 'Project Management System',
      projectType: 'Software Development',
      description: 'Custom Project Management System for Nua Design.',
      status: 'Not Started',
      confirmationStatus: 'Confirmed',
      paymentStatus: 'Payment Not Received',
      totalAmount: null,
      advanceAmount: 0,
      totalReceived: 0,
      remainingAmount: null,
      notes: 'Project confirmed. Development work is expected to start.',
    },
  },
  {
    client: {
      seedKey: 'vinayak-industries',
      clientName: 'Vinayak Industries',
      contactPerson: '',
      phone: '',
      whatsapp: '',
      email: '',
      businessAddress: '',
      businessType: '',
      clientSource: 'Direct Contact',
      status: 'Active',
      notes: 'ERP and CRM Billing System development has been completed.',
    },
    project: {
      seedKey: 'vinayak-industries-erp-crm',
      projectName: 'ERP & CRM Billing System',
      projectType: 'ERP & CRM',
      description: 'ERP and CRM Billing System development for Vinayak Industries.',
      status: 'Completed',
      confirmationStatus: 'Not Specified',
      paymentStatus: 'Not Specified',
      totalAmount: null,
      advanceAmount: null,
      totalReceived: null,
      remainingAmount: null,
      notes: 'ERP and CRM Billing System development has been completed.',
    },
  },
  {
    client: {
      seedKey: 'swagat-events',
      clientName: 'Swagat Events',
      contactPerson: '',
      phone: '',
      whatsapp: '',
      email: '',
      businessAddress: '',
      businessType: '',
      clientSource: 'Direct Contact',
      status: 'Active',
      notes: 'Advance payment has not been received. Project work has not started.',
    },
    project: {
      seedKey: 'swagat-events-initial',
      projectName: 'Project not yet specified',
      projectType: '',
      description: '',
      status: 'Not Started',
      confirmationStatus: 'Not Specified',
      paymentStatus: 'Advance Not Received',
      totalAmount: null,
      advanceAmount: 0,
      totalReceived: 0,
      remainingAmount: null,
      notes: 'Advance payment has not been received. Project work has not started.',
    },
  },
];

export const seedInitialBusinessData = async () => {
  await ensureFoundersSeeded();

  const founder = await User.findOne({ slot: 'founder1' });
  if (!founder) {
    throw new Error('Primary founder account not found after seeding founders.');
  }

  for (const item of INITIAL_ENGAGEMENTS) {
    let client = await Client.findOne({
      $or: [{ seedKey: item.client.seedKey }, { clientName: item.client.clientName }],
    });

    if (!client) {
      client = await Client.create({
        ...item.client,
        createdBy: founder._id,
        updatedBy: founder._id,
      });

      await Activity.create({
        entityType: 'Client',
        entityId: client._id,
        client: client._id,
        action: 'CREATED',
        summary: `Seeded existing client "${client.clientName}"`,
        performedBy: founder._id,
      });

      console.log(`Seeded client: ${client.clientName}`);
    } else {
      console.log(`Skipped existing client (preserving modifications): ${client.clientName}`);
    }

    const existingProject = await Project.findOne({
      $or: [
        { seedKey: item.project.seedKey },
        { client: client._id, projectName: item.project.projectName },
      ],
    });

    if (!existingProject) {
      const project = await Project.create({
        ...item.project,
        client: client._id,
        createdBy: founder._id,
        updatedBy: founder._id,
      });

      await Activity.create({
        entityType: 'Project',
        entityId: project._id,
        client: client._id,
        action: 'CREATED',
        summary: `Seeded project "${project.projectName}" for "${client.clientName}"`,
        performedBy: founder._id,
      });

      console.log(`Seeded project: ${project.projectName} (${client.clientName})`);
    } else {
      console.log(
        `Skipped existing project (preserving modifications): ${existingProject.projectName}`
      );
    }
  }
};

const isDirectRun =
  process.argv[1] &&
  import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop());

if (isDirectRun) {
  connectDB()
    .then(() => seedInitialBusinessData())
    .then(() => {
      console.log('Initial Zemnix business data seed complete.');
      return mongoose.disconnect();
    })
    .catch((err) => {
      console.error('Initial data seed error:', err);
      process.exit(1);
    });
}
