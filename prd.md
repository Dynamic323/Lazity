# Lazity — Product Requirements Document (PRD)

**Product:** Lazity  
**Type:** AI-powered social media automation engine  
**Initial Interface:** Telegram Bot  
**Status:** Development / MVP  
**Primary Goal:** Automate personal social media content creation and publishing.

## 1. Overview

Lazity is an AI-powered social media assistant designed to reduce the manual effort involved in maintaining an active social media presence.

Users can send an image, video, or simple text idea to a Telegram bot. Lazity analyses the content, generates personalised captions for different social media platforms, and distributes the content through connected publishing APIs.

The initial product is designed for personal use, with an architecture that can eventually support multiple users.

**Core philosophy:**

Create once. Let AI handle the rest.

## 2. Problem Statement

Maintaining consistency across multiple social media platforms requires repeatedly:

- Creating content.
- Writing captions.
- Adjusting captions for different platforms.
- Uploading media.
- Scheduling posts.
- Publishing manually.
- Monitoring publishing results.

This process is repetitive and time-consuming.

Lazity aims to eliminate as much of this manual work as possible through AI and social media publishing integrations.

## 3. Supported Platforms

Initial publishing targets:

| Platform | Publishing provider |
|---|---|
| Instagram | Buffer API |
| Facebook | Buffer API |
| TikTok | Buffer API |
| LinkedIn | Zernio API |
| X (Twitter) | Zernio API |

The application must use a provider-independent publishing architecture so providers can be replaced without rewriting the core engine.

## 4. Core Features

### 4.1 Telegram Bot Interface

Telegram serves as the primary interface.

Users should be able to:

- Send text messages.
- Upload images.
- Upload videos.
- Request captions.
- Preview generated content.
- Edit captions.
- Select publishing platforms.
- Publish immediately.
- Schedule posts.
- Check publishing status.

### 4.2 AI Content Generation Engine

The AI engine is responsible for understanding submitted content and generating platform-specific captions.

Input can include:

- Text ideas.
- Images.
- Videos.
- User-provided context.

The AI must understand the user's writing preferences through a configurable system prompt and examples.

It should generate different captions based on platform requirements.

Example:

- LinkedIn: Professional and conversational.
- X: Concise and engaging.
- Instagram: Engaging with appropriate hashtags.
- Facebook: Friendly and relatable.
- TikTok: Short and catchy.

The AI must not invent personal experiences, achievements, facts or events.

### 4.3 Personal Writing Style Configuration

The engine should support a persistent writing-style configuration.

Configuration should include:

- Preferred tone.
- Language preferences.
- Emoji usage.
- Hashtag preferences.
- Caption length.
- Words and expressions to avoid.
- Platform-specific instructions.

The writing style should be editable without changing application code.

### 4.4 Media Processing

The system must support image and video uploads through Telegram.

Responsibilities:

- Retrieve uploaded media.
- Validate supported file formats.
- Validate file sizes.
- Store media using external storage.
- Generate publicly accessible media URLs where required.
- Associate media with generated captions.
- Handle media processing failures.

Cloudinary or S3-compatible storage can be used.

### 4.5 Publishing Engine

The publishing engine handles communication with external social media providers.

It must:

- Route content to the appropriate provider.
- Support multiple publishing providers.
- Handle platform-specific requirements.
- Support immediate publishing.
- Support scheduled publishing.
- Track publishing results.
- Handle failed requests.
- Retry temporary failures safely.
- Avoid duplicate posts.

Provider-specific implementation must remain separate from the core application.

### 4.6 Scheduling Engine

Users should be able to schedule content for future publication.

Requirements:

- Accept scheduled date and time.
- Store scheduled jobs.
- Execute publishing jobs at the appropriate time.
- Track job execution.
- Retry temporary failures.
- Prevent duplicate execution.

Scheduling must not depend entirely on the Telegram bot remaining active.

### 4.7 Publishing Status

Every publishing operation must have an independently tracked status for each platform.

Possible statuses:

- Draft
- Awaiting approval
- Scheduled
- Processing
- Published
- Failed
- Cancelled

One platform failing must not prevent successful publication on other platforms.

## 5. Main User Workflow

1. User sends an image, video or idea to Lazity.
2. Lazity receives and validates the input.
3. Media is uploaded to storage if applicable.
4. AI analyses the content.
5. AI generates platform-specific captions.
6. Lazity presents the captions for review.
7. User edits, approves or requests regeneration.
8. User selects publishing platforms.
9. Publishing engine routes requests to the appropriate provider.
10. Lazity reports the result for each platform.

An automatic publishing mode may be introduced after the initial approval-based workflow is stable.

## 6. Proposed Technology Stack

| Component | Technology |
|---|---|
| Runtime | Node.js |
| Language | JavaScript initially |
| Bot framework | Telegraf |
| Backend | Node.js |
| AI | OpenAI API or claude basically bring your own API key |
| Database | PostgreSQL |
| Database access | Prisma |
| Media storage | Back blaze b2 |
| Publishing | Buffer API + Zernio API |
| Background jobs | BullMQ |
| Queue storage | Redis |
| Deployment | VPS / Cloud hosting |

## 7. Proposed Architecture

The application should be divided into independent modules:

- **Telegram Module:** Handles incoming messages, commands, buttons and file uploads.
- **AI Module:** Analyses content and generates captions.
- **Style Module:** Manages personal writing preferences and prompts.
- **Media Module:** Handles media retrieval, validation and storage.
- **Publishing Module:** Provides a unified publishing interface.
- **Provider Adapters:** Handle Buffer and Zernio API communication.
- **Scheduler Module:** Manages future publishing jobs.
- **Database Module:** Stores users, content, captions, schedules and publishing records.

### Provider abstraction

The core engine should not directly depend on Buffer or Zernio.

Both providers should implement a common publishing interface.

This makes it possible to introduce additional providers without modifying the AI generation or Telegram modules.

## 8. Initial Database Entities

Suggested tables:

- Users
- UserPreferences
- SocialAccounts
- Content
- Media
- Captions
- PublishingJobs
- PublishingResults

Each publishing job should reference its original content and target platform.

Each platform result should have its own status and provider response information.

## 9. MVP Scope

The first working version should focus on:

1. Telegram bot setup.
2. Receiving text and media.
3. AI-powered image understanding.
4. Personalised caption generation.
5. Platform-specific caption generation.
6. Caption editing and approval.
7. Publishing to connected accounts.
8. Publishing status tracking.
9. Basic scheduling.

The priority is a reliable automation engine, not a sophisticated user interface.

## 10. Future Features

Potential future improvements:

- Automatic publishing without approval.
- AI content idea generation.
- Content calendar.
- Performance analytics.
- Automatic content recycling.
- Best-time-to-post recommendations.
- Voice-note-to-post conversion.
- Multiple user support.
- Multiple social accounts per user.
- Web dashboard.
- Customisable AI personalities.
- AI-generated content images.
- Automatic weekly content planning.

## 11. Non-Functional Requirements

- Secure storage of API credentials.
- Reliable background processing.
- Proper error handling.
- Duplicate publishing prevention.
- Provider-independent architecture.
- Logging and monitoring.
- API rate-limit awareness.
- Graceful handling of unavailable social platforms.
- Clear publishing status notifications.

## 12. Development Philosophy

Lazity will initially be developed as a personal automation project.

Development should prioritise the underlying engine, modularity and reliability.

Avoid unnecessary abstractions and premature SaaS complexity.

Build something useful first, then expand.

**The ultimate goal: Spend less time managing social media and more time creating things worth sharing.**