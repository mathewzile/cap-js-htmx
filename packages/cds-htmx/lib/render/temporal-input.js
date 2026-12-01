const { html, raw } = require('./html')
const { evaluate } = require('../annotations/expressions')
const { isTemporal, zoneName, isTimeZone, inputValue, sampleValue } = require('../data/temporal')
const i18n = require('../i18n')

const PICKERS = { 'cds.Date': ['date', 'appointment-2'], 'cds.Time': ['time', 'time-entry-request'] }

/** The input of a date, time, date-time or time zone property, as Fiori elements edits it: the value written for the user's locale,
 *  an example as placeholder, the button of the picker, and the name of the zone beside a date-time that has its own
 *  (`Common.Timezone`). `common` are the input's id, name and PATCH attributes. Returns undefined for every other property. */
function temporalInput(field, row, value, { common, locale, cls = '' }) {
  if (field.isTimezone) {
    return html`<input type="text" class="fd-input${cls}" ${common} value="${value == null ? '' : zoneName(value, locale)}" autocomplete="off" data-hf-parsed>`
  }
  if (!isTemporal(field.type)) return undefined
  const zone = evaluate(field.timezone, row)
  const { text, wall } = inputValue(value, field.type, { locale, zone })
  const [picker, icon] = PICKERS[field.type] ?? ['datetime', 'date-time']
  const bundle = i18n.bundleFor(undefined, locale)
  const placeholder = i18n.t(bundle, 'ExampleValue').replace('{0}', () => sampleValue(field.type, locale))
  return html`<div class="hf-input-group hf-temporal${cls}" data-hf-temporal="${picker}" data-hf-value="${wall}" data-hf-locale="${locale || 'en'}">
    <input type="text" class="fd-input" ${common} value="${text}" placeholder="${placeholder}" autocomplete="off">${isTimeZone(zone) ? html`<span class="hf-temporal__zone">${zoneName(zone, locale)}</span>` : raw('')}
    <span class="hf-input-group__addon"><button type="button" class="fd-button fd-button--transparent" data-hf-picker-open tabindex="-1" aria-haspopup="dialog" aria-label="${i18n.t(bundle, 'DateOpenPicker')}"><i class="sap-icon--${icon}" aria-hidden="true"></i></button></span>
  </div>`
}

module.exports = { temporalInput }
