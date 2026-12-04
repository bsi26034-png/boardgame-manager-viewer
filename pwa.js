if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./service-worker.js', { scope: './' })
      .catch(error => {
        console.error('Viewer Service Worker registration failed:', error);
        document.querySelector('#data-status').textContent =
          'オフライン用キャッシュを準備できませんでした。オンラインで引き続き閲覧できます。';
      });
  });
}
