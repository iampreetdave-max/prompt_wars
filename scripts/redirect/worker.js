// The app was renamed from LabLoop to Hunch. Old links keep working: forward every path to the new address.
export default {
  fetch(request) {
    const url = new URL(request.url);
    return Response.redirect(`https://hunch.iampreetdave.workers.dev${url.pathname}${url.search}${url.hash}`, 301);
  },
};
