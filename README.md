# Inquiry HQ

PROJECT: INQUIRY HQ

Build this as a new application. (The original project at open-door-inquiry-hub.lovable.app is not available in this workspace, so build fresh; there is no existing implementation, backend or data to audit or preserve. Keep its core purpose: collecting and managing inquiries.)

BRAND

Name: INQUIRY HQ
Tagline: Every request. One place.
Style: Premium SaaS, minimalist, professional.
Palette: Midnight navy, electric blue, white, slate.
Typography: Inter or Geist.

PUBLIC APPLICATION

1. Modern landing page.
2. Inquiry submission form.
3. Inquiry categories.
4. Unique request ID generation.
5. Request tracking using a secure tracking mechanism.
6. Guidelines and FAQ.
7. Responsive mobile experience.

ADMIN APPLICATION

1. Secure administrator authentication.
2. Private inquiry inbox.
3. Search and filtering.
4. Status management: Pending, In Progress, Resolved.
5. Inquiry details and timestamps.
6. Email response/notification integration.
7. Analytics dashboard.

BACKEND

- Enforce server-side validation.
- Protect private inquiry data with proper authorization and database policies.
- Never expose administrator credentials or service-role keys.
- Add rate limiting and spam protection.
- Ensure public users cannot read other people's inquiries.
- Implement secure request tracking.

DESIGN QUALITY

- Responsive desktop and mobile layouts.
- Excellent visual hierarchy.
- Smooth transitions and micro-interactions.
- Loading, empty, success and error states.
- Accessible forms and navigation.
- No fake statistics or nonfunctional buttons.

EXECUTION

First implement the public experience.
Next implement the administration experience.
Finally test all critical workflows and fix regressions.

Deliver a working application, not just a static UI prototype.

This project was built with [Lovable](https://lovable.dev).

## Build with Lovable

Continue developing this project in the [Lovable editor](https://lovable.dev/projects/00d7d81a-aea6-469d-9c6b-9b86d79d2652).

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: every change made in Lovable is committed straight to this repository.
- **Full ownership**: this code is yours. Push to `main` on GitHub and your changes sync back into Lovable, ready for your next prompt.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```
