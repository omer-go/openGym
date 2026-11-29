import Icon from './Icon.jsx'
import { Thumb } from './Media.jsx'
import { fmtNum } from '../lib/format.js'
import { t } from '../lib/i18n.js'

// What says an exercise is one you have logged (lib/done-exercises.js), the same in every list:
// a check on the picture's corner, and how often in words beside it.

/** The exercise's picture, with the check when it has been logged. */
export const LoggedThumb = ({ ex, on }) => (on
  ? <span className="lg-th"><Thumb ex={ex} /><span className="lg-ck" aria-hidden="true"><Icon name="check" /></span></span>
  : <Thumb ex={ex} />)

/** "Logged 3 times" */
export const loggedTimes = n => (n === 1 ? t('Logged once') : t('Logged {0} times', fmtNum(n)))
