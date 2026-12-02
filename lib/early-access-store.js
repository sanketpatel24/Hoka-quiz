import { MAX_YEARLY_DISTANCE_KM, YEARLY_DISTANCE_DECIMALS } from './early-access.js';
import { uploadImage } from './files.js';
import { adminGraphql, assertNoUserErrors } from './shopify.js';
import { TICKET_NUMBER_REGEX, ticketNumberFor } from './ticket-number.js';
import { saveTicketImage, ticketHolderFor } from './ticket-upload.js';

export const METAOBJECT_DEFINITION = {
  name: 'Early Access submission',
  description:
    'One entry per customer with the Early Access ticket number, the ticket as a JPG and the answers from the three quiz questions.',
  displayNameKey: 'ticket_number',
  access: { storefront: 'NONE' },
  fieldDefinitions: [
    {
      key: 'ticket_number',
      name: 'Ticket number',
      description:
        "Early Access ticket number shown on the confirmation ticket: the first letter of the customer's first name (or of the last name or email when there is no first name), IN- and the last five digits of the customer ID.",
      type: 'single_line_text_field',
      required: true,
      validations: [{ name: 'regex', value: TICKET_NUMBER_REGEX }],
    },
    {
      key: 'ticket_image',
      name: 'Ticket image',
      description:
        "JPG of the Early Access ticket: the customer's first name (or last name, or the part of their email before @), the ticket number and the release date. Made by the API on every submission.",
      type: 'file_reference',
      required: false,
      validations: [{ name: 'file_type_options', value: '["Image"]' }],
    },
    {
      key: 'yearly_distance_km',
      name: 'Kilometres this year',
      description: 'Question 1: total kilometres the customer has run this year.',
      type: 'number_decimal',
      required: true,
      validations: [
        { name: 'min', value: '0' },
        { name: 'max', value: String(MAX_YEARLY_DISTANCE_KM) },
        { name: 'max_precision', value: String(YEARLY_DISTANCE_DECIMALS) },
      ],
    },
    {
      key: 'yearly_distance_screenshot',
      name: 'Yearly total screenshot',
      description: 'Question 1: screenshot of the year-to-date distance from a running app.',
      type: 'file_reference',
      required: false,
      validations: [{ name: 'file_type_options', value: '["Image"]' }],
    },
    {
      key: 'surfaces',
      name: 'Running surfaces',
      description: 'Question 2: every surface the customer runs on.',
      type: 'list.single_line_text_field',
      required: true,
    },
    {
      key: 'goal',
      name: 'Running goal',
      description: 'Question 3: what the customer is running towards.',
      type: 'single_line_text_field',
      required: true,
    },
  ],
};

export const EARLY_ACCESS_TAG = 'early-access';

export const CUSTOMER_METAFIELD = {
  type: 'metaobject_reference',
  name: 'Early Access submission',
  description: "The customer's Early Access submission entry.",
};

const CUSTOMER_LOOKUP = `
  query EarlyAccessCustomer($id: ID!) {
    customer(id: $id) { id firstName lastName defaultEmailAddress { emailAddress } }
  }
`;

const CUSTOMER_STATUS = `
  query EarlyAccessCustomerStatus($id: ID!, $namespace: String!, $key: String!) {
    customer(id: $id) {
      id
      tags
      metafield(namespace: $namespace, key: $key) {
        value
        reference {
          ... on Metaobject {
            ticketNumber: field(key: "ticket_number") { value }
            ticketImage: field(key: "ticket_image") {
              reference { ... on MediaImage { image { url } } }
            }
          }
        }
      }
    }
  }
`;

const METAOBJECT_UPSERT = `
  mutation EarlyAccessSubmissionUpsert($handle: MetaobjectHandleInput!, $metaobject: MetaobjectUpsertInput!) {
    metaobjectUpsert(handle: $handle, metaobject: $metaobject) {
      metaobject { id handle }
      userErrors { field message code }
    }
  }
`;

const CUSTOMER_LINK_SET = `
  mutation EarlyAccessSubmissionLink($metafields: [MetafieldsSetInput!]!) {
    metafieldsSet(metafields: $metafields) {
      metafields { id }
      userErrors { field message code }
    }
  }
`;

const CUSTOMER_TAGS_ADD = `
  mutation EarlyAccessCustomerTag($id: ID!, $tags: [String!]!) {
    tagsAdd(id: $id, tags: $tags) {
      node { id }
      userErrors { field message }
    }
  }
`;

function submissionHandleFor(customerId) {
  return `customer-${customerId}`;
}

function customerGid(customerId) {
  return `gid://shopify/Customer/${customerId}`;
}

export async function findCustomer(customerId) {
  const { customer } = await adminGraphql(CUSTOMER_LOOKUP, { id: customerGid(customerId) });
  if (!customer) return null;
  const person = {
    firstName: customer.firstName,
    lastName: customer.lastName,
    email: customer.defaultEmailAddress?.emailAddress,
  };
  return { ticketNumber: ticketNumberFor({ customerId, ...person }), holderName: ticketHolderFor(person) };
}

export async function readSubmissionStatus(customerId, { namespace, key }) {
  const { customer } = await adminGraphql(CUSTOMER_STATUS, { id: customerGid(customerId), namespace, key });
  if (!customer) return null;
  const tagged = (customer.tags ?? []).includes(EARLY_ACCESS_TAG);
  const linked = Boolean(customer.metafield?.value);
  const entry = customer.metafield?.reference;
  return {
    submitted: tagged && linked,
    ticketNumber: entry?.ticketNumber?.value ?? null,
    ticketImageUrl: entry?.ticketImage?.reference?.image?.url ?? null,
  };
}

async function upsertEntry(customerId, metaobjectType, values) {
  const data = await adminGraphql(METAOBJECT_UPSERT, {
    handle: { type: metaobjectType, handle: submissionHandleFor(customerId) },
    metaobject: {
      fields: Object.entries(values).map(([key, value]) => ({ key, value })),
    },
  });

  const { metaobject, userErrors } = data.metaobjectUpsert;
  assertNoUserErrors('metaobjectUpsert', userErrors);
  return metaobject;
}

async function linkToCustomer(customerId, { namespace, key }, entryId) {
  const data = await adminGraphql(CUSTOMER_LINK_SET, {
    metafields: [
      {
        ownerId: customerGid(customerId),
        namespace,
        key,
        type: CUSTOMER_METAFIELD.type,
        value: entryId,
      },
    ],
  });

  assertNoUserErrors('metafieldsSet', data.metafieldsSet.userErrors);
}

async function tagCustomer(customerId) {
  const data = await adminGraphql(CUSTOMER_TAGS_ADD, { id: customerGid(customerId), tags: [EARLY_ACCESS_TAG] });
  assertNoUserErrors('tagsAdd', data.tagsAdd.userErrors);
}

export async function saveSubmission({ customerId, customer, answers, screenshot, releaseDate, target }) {
  const { ticketNumber, holderName } = customer;
  const values = {
    ticket_number: ticketNumber,
    yearly_distance_km: String(answers.yearly_distance_km),
    surfaces: JSON.stringify(answers.surfaces),
    goal: answers.goal,
  };

  const [screenshotId, ticket] = await Promise.all([
    screenshot
      ? uploadImage({
          bytes: screenshot.bytes,
          mimeType: screenshot.mimeType,
          filename: `early-access-yearly-distance-${customerId}.${screenshot.extension}`,
          alt: 'Year-to-date running distance screenshot',
        })
      : null,
    saveTicketImage({ customerId, ticketNumber, holderName, opens: releaseDate }),
  ]);

  if (screenshotId) values.yearly_distance_screenshot = screenshotId;
  if (ticket) values.ticket_image = ticket.fileId;

  const entry = await upsertEntry(customerId, target.metaobjectType, values);
  await Promise.all([linkToCustomer(customerId, target.customerMetafield, entry.id), tagCustomer(customerId)]);

  return {
    ticketNumber,
    answers,
    screenshotSaved: Boolean(screenshotId),
    ticketImageSaved: Boolean(ticket),
    ticketImage: ticket?.dataUrl ?? null,
    ticketJpeg: ticket?.bytes ?? null,
  };
}
