'use strict';
// Timere i en worker drosles ikke, når panelets fane ligger i baggrunden.
let timer = null;
self.onmessage = ({ data }) => {
  clearInterval(timer);
  if (data > 0) timer = setInterval(() => self.postMessage(0), data);
};
