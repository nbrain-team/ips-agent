/**
 * privateMail — people whose email only they can search.
 *
 * Their mailboxes, and every message they sent, received or are quoted in, are
 * left out of everyone else's email searches: administrators, and calls from
 * the Ingram Brain, included. The one exception is the searcher's own mailbox,
 * where a message they were sent stays searchable.
 *
 * `addresses` lists every address the person uses, because the same message is
 * filed under whichever one it was sent to.
 */
const PEOPLE = [
  {
    name: 'Rachel Guzman',
    addresses: ['r.guzman@ingrambusinesses.com'],
    quotedAs: ['Rachel Guzman', 'Guzman, Rachel'],
  },
  {
    name: 'Philip Ingram',
    addresses: [
      'p.ingram@ipsaecorp.com',
      'p.ingram@ingrambusinesses.com',
      'pr.ingram@outlook.com',
      'pingram@studiogolfclub.com',
      'p.ingram@tea2goelpaso.com',
      'p.ingram@ingramproperty.com',
    ],
    quotedAs: ['Philip Ingram', 'Phil Ingram', 'Ingram, Philip', 'Ingram, Phil'],
  },
];

const norm = (email) => String(email || '').trim().toLowerCase();

/** The private person an address belongs to, or null. */
function personFor(email) {
  const e = norm(email);
  return PEOPLE.find((p) => p.addresses.includes(e)) || null;
}

/** Every address that is the same person as `email`. */
function ownAddresses(email) {
  const e = norm(email);
  if (!e) return [];
  return personFor(e)?.addresses || [e];
}

/** Private people whose mail `viewerEmail` must not see. */
function hiddenFrom(viewerEmail) {
  const viewer = personFor(viewerEmail);
  return PEOPLE.filter((p) => p !== viewer);
}

/** True when both addresses belong to the same private person. */
function samePerson(a, b) {
  const p = personFor(a);
  return Boolean(p) && p === personFor(b);
}

/** Matches a body that quotes one of `people`: by address, or by name in a reply or forward header. */
function quotedPattern(people) {
  const names = people.flatMap((p) => p.quotedAs).join('|');
  const addresses = people.flatMap((p) => p.addresses).map((a) => a.replace(/\./g, '\\.')).join('|');
  return `(${addresses})|(from:[\\s"'*]*(${names}))|((${names})[^\\n]{0,120}wrote:)`;
}

module.exports = { PEOPLE, personFor, ownAddresses, hiddenFrom, samePerson, quotedPattern };
