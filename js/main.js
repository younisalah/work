/* Work — palette and plan
   PIN gate and card accordions. No frameworks, ES6+ only. */

/* ---------------------------------------------------------------------------
   THE PIN
   The page is locked with a 4-digit PIN. Only its SHA-256 hash lives here, so
   the PIN itself is never written in the code.

   To change the PIN:
     1. Open this page in a browser, press F12 (or right-click → Inspect) to
        open the console.
     2. Type:  await window.bildHashPin('1234')   ← your own 4 digits
     3. Copy the long hex string it prints and paste it over PIN_HASH below.
   --------------------------------------------------------------------------- */
const PIN_HASH = '36ab771eba23f49d7ae43af88c601f3de8fccb201250906a4085444ae765f2db';

const PIN_SESSION_KEY = 'work-unlocked';
const PIN_LENGTH = 4;

/* SHA-256 of a PIN, as lowercase hex. */
async function hashPin(pin) {
    const bytes = new TextEncoder().encode(pin);
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest))
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join('');
}

/* Console helper, so a new hash can be made on the page itself. */
window.bildHashPin = hashPin;

function isUnlocked() {
    try {
        return sessionStorage.getItem(PIN_SESSION_KEY) === '1';
    } catch (error) {
        return false;
    }
}

function rememberUnlock() {
    try {
        sessionStorage.setItem(PIN_SESSION_KEY, '1');
    } catch (error) {
        /* Private mode: the gate simply asks again next time. */
    }
}

function showWork() {
    const gate = document.getElementById('pinGate');
    const content = document.getElementById('workContent');
    if (gate) {
        gate.hidden = true;
    }
    if (content) {
        content.hidden = false;
    }
}

/* On-screen keypad: digits fill four dots, and the fourth one checks the PIN. */
function setupPin() {
    const gate = document.getElementById('pinGate');
    const card = document.getElementById('pinCard');
    const pad = document.getElementById('pinPad');
    const dots = Array.from(document.querySelectorAll('.pin__dot'));
    const error = document.getElementById('pinError');
    if (!gate || !pad || !dots.length || !error) {
        return;
    }

    if (isUnlocked()) {
        showWork();
        return;
    }

    let entry = '';
    let checking = false;

    const paint = () => {
        dots.forEach((dot, index) => {
            dot.classList.toggle('is-filled', index < entry.length);
        });
    };

    const reset = () => {
        entry = '';
        paint();
    };

    async function check() {
        if (checking) {
            return;
        }
        checking = true;

        if (!window.crypto || !window.crypto.subtle) {
            error.textContent = 'This page needs an https connection to unlock.';
            error.hidden = false;
            reset();
            checking = false;
            return;
        }

        const hash = await hashPin(entry);

        if (hash === PIN_HASH) {
            rememberUnlock();
            error.hidden = true;
            reset();
            showWork();
            window.scrollTo(0, 0);
        } else {
            error.textContent = 'Wrong PIN.';
            error.hidden = false;
            if (card) {
                card.classList.remove('is-wrong');
                void card.offsetWidth;
                card.classList.add('is-wrong');
            }
            reset();
        }

        checking = false;
    }

    const press = (digit) => {
        if (checking || entry.length >= PIN_LENGTH) {
            return;
        }
        entry += digit;
        error.hidden = true;
        paint();
        if (entry.length === PIN_LENGTH) {
            window.setTimeout(check, 130);
        }
    };

    pad.addEventListener('click', (event) => {
        const key = event.target.closest('.pin__key');
        if (!key) {
            return;
        }
        if (key.dataset.digit) {
            press(key.dataset.digit);
        } else if (key.dataset.action === 'delete') {
            entry = entry.slice(0, -1);
            paint();
        } else if (key.dataset.action === 'clear') {
            reset();
            error.hidden = true;
        }
    });

    /* A physical keyboard works too, for anyone on a desktop. */
    document.addEventListener('keydown', (event) => {
        if (!gate.hidden) {
            if (/^[0-9]$/.test(event.key)) {
                press(event.key);
                event.preventDefault();
            } else if (event.key === 'Backspace') {
                entry = entry.slice(0, -1);
                paint();
                event.preventDefault();
            }
        }
    });
}

/* Cards open and close on click, and the same click on Enter or Space. */
function setupCards() {
    document.querySelectorAll('.card__toggle').forEach((toggle) => {
        toggle.addEventListener('click', () => {
            const card = toggle.closest('.card');
            const isOpen = card.classList.toggle('is-open');
            toggle.setAttribute('aria-expanded', String(isOpen));
        });
    });
}

setupPin();
setupCards();
