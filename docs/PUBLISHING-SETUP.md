# Publishing setup

Each platform accepts uploads only from a registered developer app. You create it once in your own account. Then in ClipNest open **Publish > Accounts > Set up**, paste the ID and secret, and choose **Connect**. The secret and sign-in are encrypted with your Windows account.

Platform rules and console names change. If a step looks different, follow the platform's own page.

## YouTube Shorts

1. Open https://console.cloud.google.com and create a project.
2. Turn on **YouTube Data API v3**.
3. Set up the OAuth consent screen and add your Google account as a test user.
4. Create an OAuth client of type **Desktop app**. Copy the client ID and secret.

Google may keep uploads from unaudited projects private. While the consent screen is in testing, Google may also ask you to reconnect about once a week.

## Facebook Reels

1. You need a Facebook Page you manage. Personal profiles are not supported.
2. Open https://developers.facebook.com/apps and create an app with Facebook Login.
3. Register the redirect address `http://localhost:53682/callback/`.
4. Permissions: `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`.
5. Copy the App ID and App secret.

Reels must be 3 to 90 seconds long.

## Instagram Reels

1. You need an Instagram Business or Creator account linked to a Facebook Page.
2. Use the same Meta app and redirect address, with Facebook Login for Business.
3. Permissions: `instagram_basic`, `instagram_content_publish`, `pages_show_list`, `pages_read_engagement`.

Meta requires app review before people outside your app can use it.

## TikTok

1. Open https://developers.tiktok.com/apps and create an app.
2. Add **Login Kit** (Desktop) and **Content Posting API** with Direct Post.
3. Register the redirect address `http://127.0.0.1:53682/callback/`.
4. Scopes: `user.info.basic`, `video.publish`.
5. Copy the client key and secret.

Until TikTok audits the app, posts can only be "Only me" from a private account.

## First post

Publish one short test clip with restricted visibility and check it on the platform before queuing many parts.

Local schedules run only while this PC is on, the app is open and the internet works. YouTube can publish scheduled videos itself once they are uploaded.

Without an approved app, use the manual option: open the rendered file, copy the caption, upload it yourself, then choose **Mark as posted**.
