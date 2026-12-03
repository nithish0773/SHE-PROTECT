fetch('/api/public/overview')
  .then((r) => r.json())
  .then((data) => {
    const el = document.getElementById('public-stats');
    if (el && typeof data.lawyers === 'number') {
      el.textContent = `${data.lawyers} Verified Lawyers • ${data.complaints} Safety Cases Tracked • 24/7 Emergency Support`;
    }
  })
  .catch(() => {});
