import { useEffect, useRef } from 'react';

let scriptPromise;

const loadTurnstile = () => {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (scriptPromise) return scriptPromise;

  scriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true;
    script.defer = true;
    script.onload = () => {
      if (window.turnstile) resolve(window.turnstile);
      else {
        scriptPromise = null;
        script.remove();
        reject(new Error('Turnstile did not initialize'));
      }
    };
    script.onerror = () => {
      scriptPromise = null;
      script.remove();
      reject(new Error('Turnstile failed to load'));
    };
    document.head.appendChild(script);
  });

  return scriptPromise;
};

export default function TurnstileWidget({ onToken, onError, resetKey }) {
  const containerRef = useRef(null);
  const widgetIdRef = useRef(null);
  const callbacksRef = useRef({ onToken, onError });
  const siteKey = import.meta.env.VITE_TURNSTILE_SITE_KEY;

  useEffect(() => {
    callbacksRef.current = { onToken, onError };
  }, [onError, onToken]);

  useEffect(() => {
    let active = true;
    if (!siteKey) {
      callbacksRef.current.onError('CAPTCHA is not configured. Set VITE_TURNSTILE_SITE_KEY.');
      return () => {
        active = false;
      };
    }

    loadTurnstile()
      .then(turnstile => {
        if (!active || !containerRef.current) return;
        widgetIdRef.current = turnstile.render(containerRef.current, {
          sitekey: siteKey,
          callback: token => callbacksRef.current.onToken(token),
          'expired-callback': () => callbacksRef.current.onToken(''),
          'error-callback': () => callbacksRef.current.onError('CAPTCHA verification failed to load. Please refresh and try again.'),
        });
      })
      .catch(() => {
        if (active) callbacksRef.current.onError('CAPTCHA verification failed to load. Please refresh and try again.');
      });

    return () => {
      active = false;
      if (widgetIdRef.current !== null && window.turnstile) {
        window.turnstile.remove(widgetIdRef.current);
        widgetIdRef.current = null;
      }
    };
  }, [siteKey]);

  useEffect(() => {
    if (widgetIdRef.current !== null && window.turnstile) {
      window.turnstile.reset(widgetIdRef.current);
      callbacksRef.current.onToken('');
    }
  }, [resetKey]);

  return <div ref={containerRef} />;
}
