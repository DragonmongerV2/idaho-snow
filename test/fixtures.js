// Minimal stand-ins for the real resort depth panels. No live requests in tests.
export const bogus = (depth = 18, timestamp = "December 22nd, 5:17 AM") => `
  <div class="site-post-snowzone-blocks-snow-totals">
    <dl><div><dt>Total Depth</dt><dd><span class="value">${depth}</span><span>″</span></dd></div></dl>
    <div class="last-updated"><span class="date">${timestamp}</span></div>
  </div>`;

export const brundage = (base = 28) => `
  <p>Trail Conditions Report (Last Updated 12/22/26 1:11PM MST)</p>
  <div class="weather-conditions-snow-depths"><ul>
    <li><span>Base</span><span></span><span>${base}″</span></li>
    <li><span>LakeView</span><span></span><span>42″</span></li>
    <li><span>Summit</span><span></span><span>40″</span></li>
  </ul></div>`;

export const tamarack = (mid = 27) => `
  <div class="sr-summary__card"><span class="sr-summary__updated">Last update: 22 Dec 2026 at 6:40 AM</span></div>
  <div class="sr-summary__inner"><div class="sr-stats--snow">
    <div class="sr-stat"><span class="sr-stat__label">Summit Base Depth</span><span class="sr-stat__value">34″</span></div>
    <div class="sr-stat"><span class="sr-stat__label">Mid Base Depth</span><span class="sr-stat__value">${mid}″</span></div>
  </div></div>`;
