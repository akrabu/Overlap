const encoder = new TextEncoder();

function escapeText(value) {
  return String(value ?? '').replace(/\\/g, '\\\\').replace(/\r\n?|\n/g, '\\n')
    .replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/[\x00-\x08\x0a-\x1f\x7f]/g, '');
}

// Calendar lines are folded at octet boundaries, never inside a Unicode character.
function fold(line) {
  const parts = [];
  let current = '';
  let size = 0;
  for (const char of line) {
    const bytes = encoder.encode(char).length;
    if (size + bytes > 75) {
      parts.push(current);
      current = ' ';
      size = 1;
    }
    current += char;
    size += bytes;
  }
  parts.push(current);
  return parts.join('\r\n');
}

function utc(value) {
  return new Date(value).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

export function calendarResponse(poll, optionId) {
  const option = poll.options.find(item => item.id === optionId);
  const confirmed = Boolean(poll.winner);
  const eligible = option && (confirmed ? option.id === poll.winner :
    option.count > 0 && poll.options.every(item => item.count <= option.count));

  if (!poll.closed || !eligible || Date.parse(poll.expiresAt) <= Date.now()) {
    return new Response('Calendar download unavailable.', { status: 404, headers: {'Cache-Control': 'no-store'} });
  }
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Overlap//Event Poll//EN', 'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT', 'UID:' + escapeText(poll.id + '-' + option.id) + '@overlap.akrabu.app',
    'DTSTAMP:' + utc(Date.now()), 'SEQUENCE:' + (Number.isSafeInteger(poll.revision) ? poll.revision : 0),
    'SUMMARY:' + escapeText((confirmed ? '' : 'MAYBE — ') + poll.title),
    'STATUS:' + (confirmed ? 'CONFIRMED' : 'TENTATIVE')
  ];
  if (option.time) {
    const start = Date.parse(option.start);
    lines.push('DTSTART:' + utc(start));
    if (poll.duration > 0) lines.push('DTEND:' + utc(start + poll.duration * 60000));
  } else {
    // All-day end dates are exclusive. Compute on the civil date, independent of time zone.
    const next = new Date(option.date + 'T00:00:00Z');
    next.setUTCDate(next.getUTCDate() + 1);
    lines.push('DTSTART;VALUE=DATE:' + option.date.replace(/-/g, ''),
      'DTEND;VALUE=DATE:' + next.toISOString().slice(0, 10).replace(/-/g, ''));
  }
  if (poll.locationLabel) lines.push('LOCATION:' + escapeText(poll.locationLabel));
  if (poll.mapUrl) lines.push('DESCRIPTION:' + escapeText(poll.mapUrl));
  lines.push('END:VEVENT', 'END:VCALENDAR');
  return new Response(lines.map(fold).join('\r\n') + '\r\n', {
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': 'attachment; filename="overlap-' + poll.code.toLowerCase().replace(/[^a-z]/g, '') + '-' + option.date + '.ics"',
      'Cache-Control': 'no-store'
    }
  });
}
