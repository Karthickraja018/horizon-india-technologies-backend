import type { CollectionConfig } from 'payload'
import { APIError } from 'payload'

import { adminsOnly, isAdmin } from '../lib/access'

/** Visitor input goes into an HTML e-mail, so it must be escaped. */
const escapeHtml = (value: unknown): string =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

/** Header values must not contain line breaks. */
const oneLine = (value: unknown): string => String(value ?? '').replace(/[\r\n]+/g, ' ')

const LIMITS: Record<string, number> = { name: 100, company: 150, phone: 30, email: 254, message: 5000 }

export const Leads: CollectionConfig = {
  slug: 'leads',
  enableQueryPresets: true,
  labels: {
    singular: 'Lead',
    plural: 'Leads',
  },
  admin: {
    useAsTitle: 'name',
    defaultColumns: ['viewed', 'name', 'phone', 'product', 'createdAt'],
    group: 'Leads',
    description: 'Contact form submissions — check here daily for new inquiries.',
    components: {
      beforeListTable: ['@/components/admin/LeadsQuickFilters#LeadsQuickFilters'],
    },
  },
  hooks: {
    beforeValidate: [
      ({ data, operation, req }) => {
        // Admins editing a lead are trusted; public submissions are checked.
        if (operation !== 'create' || !data || isAdmin(req)) return data
        for (const [field, max] of Object.entries(LIMITS)) {
          const value = data[field]
          if (typeof value === 'string') {
            data[field] = value.trim()
            if (data[field].length > max) throw new APIError(`${field} is too long.`, 400)
          }
        }
        const digits = String(data.phone ?? '').replace(/[\s\-().+]/g, '')
        if (!/^\d{8,15}$/.test(digits)) throw new APIError('Enter a valid phone number.', 400)
        return data
      },
    ],
    afterChange: [
      async ({ doc, operation, req }) => {
        if (operation !== 'create') return
        const notifyTo = process.env.LEAD_NOTIFICATION_EMAIL
        if (!notifyTo) return

        try {
          await req.payload.sendEmail({
            to: notifyTo,
            subject: `New enquiry from ${oneLine(doc.name)}${doc.company ? ` (${oneLine(doc.company)})` : ''}`,
            html: `
              <h2>New website enquiry</h2>
              <p><strong>Name:</strong> ${escapeHtml(doc.name)}</p>
              <p><strong>Company:</strong> ${escapeHtml(doc.company || '—')}</p>
              <p><strong>Phone:</strong> ${escapeHtml(doc.phone)}</p>
              <p><strong>Email:</strong> ${escapeHtml(doc.email)}</p>
              <p><strong>Message:</strong></p>
              <pre style="white-space: pre-wrap; font-family: inherit;">${escapeHtml(doc.message || '—')}</pre>
              <p>View and manage this lead in the admin panel.</p>
            `,
          })
        } catch (err) {
          req.payload.logger.error(`Failed to send lead notification email: ${err}`)
        }
      },
    ],
  },
  access: {
    /**
     * Public, unless LEADS_INGEST_KEY is set: then only requests carrying it (the website's
     * /api/enquiry route) or an admin can create leads. Set the same key on both apps.
     */
    create: ({ req }) => {
      const key = process.env.LEADS_INGEST_KEY
      if (!key || isAdmin(req)) return true
      return req.headers.get('x-leads-key') === key
    },
    read: adminsOnly,
    update: adminsOnly,
    delete: adminsOnly,
  },
  defaultSort: '-createdAt',
  fields: [
    {
      name: 'viewed',
      type: 'checkbox',
      label: 'Status',
      defaultValue: false,
      admin: {
        description: 'Turn on after you have reviewed this lead.',
        position: 'sidebar',
        components: {
          Cell: '@/components/admin/ViewedLeadCell#ViewedLeadCell',
        },
      },
    },
    {
      name: 'name',
      type: 'text',
      required: true,
      label: 'Name',
    },
    {
      name: 'company',
      type: 'text',
      label: 'Company',
    },
    {
      name: 'phone',
      type: 'text',
      required: true,
      label: 'Phone',
    },
    {
      name: 'email',
      type: 'email',
      required: true,
      label: 'Email',
    },
    {
      name: 'product',
      type: 'relationship',
      relationTo: 'products',
      label: 'Product interest',
      admin: {
        description: 'Optional — product the visitor asked about.',
      },
    },
    {
      name: 'message',
      type: 'textarea',
      label: 'Message',
    },
  ],
}
