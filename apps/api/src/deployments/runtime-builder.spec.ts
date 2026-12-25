import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  detectRuntimeKind,
  generateRuntimeDockerfile,
  inspectWorkspaceRuntime,
  validateRuntimeVersion,
  validateWorkspaceForRuntime,
} from './runtime-builder';

describe('Multi-Runtime Detection, Validation & Dockerfile Generation', () => {
  let tmpRoot: string;

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'semay-runtime-spec-'));
  });

  afterEach(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it('detects Laravel/PHP projects and generates Apache + Composer UID 1000 Dockerfile', () => {
    const dir = path.join(tmpRoot, 'laravel-app');
    fs.mkdirSync(path.join(dir, 'public'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'artisan'), '#!/usr/bin/env php');
    fs.writeFileSync(path.join(dir, 'public', 'index.php'), '<?php echo "ok";');
    fs.writeFileSync(
      path.join(dir, 'composer.json'),
      JSON.stringify({
        require: { php: '^8.3', 'laravel/framework': '^11.0' },
      }),
    );

    const profile = inspectWorkspaceRuntime(dir);
    expect(profile.framework).toBe('laravel');
    expect(profile.runtimeVersion).toBe('php:8.3');
    expect(profile.outputDirectory).toBe('public');

    const df = generateRuntimeDockerfile(
      { framework: 'laravel', runtimeVersion: 'php:8.3' },
      dir,
      8080,
      'php',
    );
    expect(df).toContain('FROM php:8.3-apache');
    expect(df).toContain('COPY --from=composer:2');
    expect(df).toContain('/app/public');
    expect(df).toContain('USER 1000:1000');
  });

  it('detects Spring Boot / Maven & Gradle projects and builds multi-stage Temurin Dockerfile', () => {
    const dir = path.join(tmpRoot, 'spring-app');
    fs.mkdirSync(dir);
    fs.writeFileSync(
      path.join(dir, 'pom.xml'),
      '<project><properties><java.version>21</java.version></properties><dependencies><dependency>spring-boot-starter-web</dependency></dependencies></project>',
    );
    fs.writeFileSync(path.join(dir, 'mvnw'), '#!/bin/sh\n');

    const profile = inspectWorkspaceRuntime(dir);
    expect(profile.framework).toBe('springboot');
    expect(profile.runtimeVersion).toBe('java:21');
    expect(profile.buildCommand).toContain('./mvnw');

    const df = generateRuntimeDockerfile(
      {
        framework: 'springboot',
        runtimeVersion: 'java:21',
        startCommand: 'java -Xmx256m -jar /app/app.jar',
      },
      dir,
      8080,
      'java',
    );
    expect(df).toContain('FROM eclipse-temurin:21-jdk-alpine AS builder');
    expect(df).toContain('FROM eclipse-temurin:21-jre-alpine');
    expect(df).toContain('USER 1000:1000');
    expect(df).toContain('java -Xmx256m -jar /app/app.jar');
  });

  it('detects Go modules and builds static binary into alpine:3.21 image', () => {
    const dir = path.join(tmpRoot, 'go-app');
    fs.mkdirSync(dir);
    fs.writeFileSync(
      path.join(dir, 'go.mod'),
      'module example.com/app\n\ngo 1.23\n',
    );
    fs.writeFileSync(path.join(dir, 'main.go'), 'package main\nfunc main() {}');

    const profile = inspectWorkspaceRuntime(dir);
    expect(profile.framework).toBe('go');
    expect(profile.runtimeVersion).toBe('go:1.23');

    const df = generateRuntimeDockerfile(
      { framework: 'go', runtimeVersion: 'go:1.23' },
      dir,
      8080,
      'go',
    );
    expect(df).toContain('FROM golang:1.23-alpine AS builder');
    expect(df).toContain('FROM alpine:3.21');
    expect(df).toContain('CGO_ENABLED=0 GOOS=linux go build');
    expect(df).toContain('USER 1000:1000');
  });

  it('detects .NET / ASP.NET Core csproj and builds multi-stage MCR runtime image', () => {
    const dir = path.join(tmpRoot, 'dotnet-app');
    fs.mkdirSync(dir);
    fs.writeFileSync(
      path.join(dir, 'SemayOrdersApi.csproj'),
      '<Project Sdk="Microsoft.NET.Sdk.Web"><PropertyGroup><TargetFramework>net8.0</TargetFramework></PropertyGroup></Project>',
    );

    const profile = inspectWorkspaceRuntime(dir);
    expect(profile.framework).toBe('dotnet');
    expect(profile.runtimeVersion).toBe('dotnet:8.0');
    expect(profile.startCommand).toBe('dotnet SemayOrdersApi.dll');

    const df = generateRuntimeDockerfile(
      { framework: 'dotnet', runtimeVersion: 'dotnet:8.0' },
      dir,
      8080,
      'dotnet',
    );
    expect(df).toContain(
      'FROM mcr.microsoft.com/dotnet/sdk:8.0-alpine AS builder',
    );
    expect(df).toContain('FROM mcr.microsoft.com/dotnet/aspnet:8.0-alpine');
    expect(df).toContain('dotnet /app/SemayOrdersApi.dll');
    expect(df).toContain('USER 1000:1000');
  });

  it('rejects missing runtime source files and invalid runtime versions cleanly', () => {
    const emptyDir = path.join(tmpRoot, 'empty');
    fs.mkdirSync(emptyDir);

    expect(() =>
      validateWorkspaceForRuntime('go', { framework: 'go' }, emptyDir, false),
    ).toThrow(/Go project validation failed/);

    expect(() =>
      validateWorkspaceForRuntime(
        'java',
        { framework: 'springboot' },
        emptyDir,
        false,
      ),
    ).toThrow(/Java\/Spring Boot project validation failed/);

    expect(() =>
      validateWorkspaceForRuntime(
        'php',
        { framework: 'laravel' },
        emptyDir,
        false,
      ),
    ).toThrow(/PHP\/Laravel project validation failed/);

    expect(() =>
      validateWorkspaceForRuntime(
        'dotnet',
        { framework: 'dotnet' },
        emptyDir,
        false,
      ),
    ).toThrow(/\.NET \/ ASP\.NET Core project validation failed/);

    expect(() => validateRuntimeVersion('php:5.6; RUN evil')).toThrow(
      /Unsupported runtimeVersion/,
    );
  });

  it('skips generated Dockerfile validation when custom Dockerfile exists', () => {
    const customDir = path.join(tmpRoot, 'custom');
    fs.mkdirSync(customDir);
    fs.writeFileSync(path.join(customDir, 'Dockerfile'), 'FROM scratch\n');

    expect(() =>
      validateWorkspaceForRuntime(
        detectRuntimeKind({ framework: 'go' }, customDir),
        { framework: 'go', runtimeVersion: 'custom:1' },
        customDir,
        true,
      ),
    ).not.toThrow();
  });

  it('includes pdo_pgsql + redis in PHP Dockerfile and guards Java Gradle JAR selection against missing target/ and gradle-wrapper.jar', () => {
    const phpDir = path.join(tmpRoot, 'php-pg');
    fs.mkdirSync(phpDir);
    fs.writeFileSync(path.join(phpDir, 'index.php'), '<?php echo "hi";');

    const phpDf = generateRuntimeDockerfile(
      { framework: 'php', runtimeVersion: 'php:8.3' },
      phpDir,
      8080,
      'php',
    );
    expect(phpDf).toContain('libpq-dev');
    expect(phpDf).toContain('pdo_pgsql');
    expect(phpDf).toContain('redis');

    const gradleDir = path.join(tmpRoot, 'gradle-app');
    fs.mkdirSync(path.join(gradleDir, 'gradle', 'wrapper'), {
      recursive: true,
    });
    fs.writeFileSync(path.join(gradleDir, 'build.gradle'), 'plugins {}');
    fs.writeFileSync(path.join(gradleDir, 'gradlew'), '#!/bin/sh\n');

    const javaDf = generateRuntimeDockerfile(
      { framework: 'springboot', runtimeVersion: 'java:21' },
      gradleDir,
      8080,
      'java',
    );
    expect(javaDf).toContain('[ -d "$d" ]');
    expect(javaDf).toContain('! -path "*/gradle/wrapper/*"');
  });
});
