// The one form between the page and the payment.
const form = document.getElementById('order');
const field = (name) => form.elements.namedItem(name);
const button = document.getElementById('pay');
const label = button.textContent;
const problem = document.getElementById('problem');
const signName = document.getElementById('sign-name');

/** The sign over the door says what they type. */
function hang() {
  const text = field('name').value.trim() || page.signName;
  signName.textContent = text;
  signName.style.setProperty('--n', Math.max(6, [...text].length));
}
field('name').addEventListener('input', hang);
hang();

function say(message, input) {
  problem.textContent = message;
  for (const name of ['name', 'email', 'agree']) {
    const bad = field(name) === input;
    field(name).toggleAttribute('aria-invalid', false);
    if (bad) field(name).setAttribute('aria-invalid', 'true');
  }
  input?.focus();
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (button.disabled) return;
  const name = field('name').value.trim();
  const email = field('email').value.trim();
  if (!name) return say(page.errors.name, field('name'));
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return say(page.errors.email, field('email'));
  if (!field('agree').checked) return say(page.errors.agree, field('agree'));
  say('');
  button.disabled = true;
  button.textContent = page.paying;
  try {
    const { checkoutUrl } = await api('POST', '/shop/api/orders', {
      product: page.product,
      locale: page.locale,
      name,
      email,
      adult: true,
      terms: true,
      ...(page.testCode ? { testCode: page.testCode } : {}),
      ...(page.from ? { source: page.from } : {}),
    });
    location.href = checkoutUrl;
  } catch (err) {
    say(page.errors[err.message] || page.errors.other);
    button.disabled = false;
    button.textContent = label;
  }
});
// Coming back from the payment page with the back button.
addEventListener('pageshow', () => {
  button.disabled = false;
  button.textContent = label;
  hang();
});

// The button at the bottom of a phone's screen goes to the form, and leaves once it is there.
const toForm = document.getElementById('to-form');
toForm.addEventListener('click', (e) => {
  e.preventDefault();
  field('name').focus({ preventScroll: true });
  field('name').scrollIntoView({ block: 'center', behavior: calm ? 'auto' : 'smooth' });
});
new IntersectionObserver(([entry]) => {
  const past = entry.boundingClientRect.top < 0;
  toForm.classList.toggle('away', entry.isIntersecting || past);
}).observe(field('email'));
