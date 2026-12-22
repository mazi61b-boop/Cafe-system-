// کارتخوان آزمایشی: بعد از ۴ ثانیه تأیید می‌کند. اگر مبلغ به ۱۳ ختم شود رد می‌کند (برای تست).
export default {
  name: 'mock',
  status: async () => ({ connected: true }),
  charge: (ch, { amount }) => new Promise((resolve) => setTimeout(() => {
    if (ch.state !== 'waiting') return resolve({});
    resolve(amount % 100 === 13 ? { state: 'declined', message: 'موجودی کافی نیست' } : { state: 'approved', rrn: String(Math.floor(Math.random() * 1e12)).padStart(12, '0'), card_last4: '6037' });
  }, 4000)),
};
