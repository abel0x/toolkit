#!/usr/bin/env python3
"""Make the logs tests/analysis-vectors.mjs reads, and logs.json: the events in them.

    python3 tests/fixtures/analysis/make_logs.py

The same events are written by Python's logging module, by Go's log and
log/slog packages and by Ruby's Logger, each in its own words, and in the
documented formats of nginx, Apache and syslog. Needs Go and Ruby. The logs
stay in the repository, as .txt because Git ignores .log files; this script is
only needed to change them.
"""
import datetime
import json
import logging
import os
import random
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
UTC = datetime.timezone.utc
# From 30 December to 3 January, so that logs without a year pass New Year.
START = int(datetime.datetime(2026, 12, 30, 21, 15, 7, tzinfo=UTC).timestamp() * 1000)
LEVELS = ['debug', 'info', 'warn', 'error']
TEXTS = {
    'debug': 'cache lookup for key user:{n} took {m} ms', 'info': 'request {n} finished', 'warn': 'queue holds {n} jobs',
    'error': 'cannot reach 10.0.{m}.{k}:5432 (attempt {k})',
}


def events():
    pick = random.Random(20261229)
    time = START
    found = []
    for _ in range(240):
        time += pick.choice([3, 40, 900, 5000, 61000, 900000, 7200000]) + pick.randrange(1000)
        level = pick.choice(LEVELS)
        found.append({'time': time, 'level': level, 'text': TEXTS[level].format(n=pick.randrange(100000), m=pick.randrange(250), k=pick.randrange(1, 9))})
    return found


def write(name, text):
    with open(os.path.join(HERE, name), 'w', encoding='utf-8', newline='') as handle:
        handle.write(text)


def when(event, zone=UTC):
    return datetime.datetime.fromtimestamp(event['time'] / 1000, zone)


def python_logging(found):
    formatter = logging.Formatter('%(asctime)s - %(name)s - %(levelname)s - %(message)s')
    formatter.converter = __import__('time').gmtime
    lines = []
    for index, event in enumerate(found):
        info = None
        if event['level'] == 'error' and index % 3 == 0:
            try:
                raise ConnectionError('refused\n2 more tries')
            except ConnectionError:
                info = sys.exc_info()
        level = {'warn': 'WARNING'}.get(event['level'], event['level'].upper())
        record = logging.LogRecord('app.db', getattr(logging, level), 'app.py', 1, event['text'], (), info)
        record.created = event['time'] / 1000
        record.msecs = event['time'] % 1000
        text = formatter.format(record).replace(os.path.abspath(__file__), '/srv/app.py')
        lines.append(text + '\n')
    return ''.join(lines)


GO = r'''package main

import (
	"context"
	"encoding/json"
	"log"
	"log/slog"
	"os"
	"time"
)

type event struct {
	Time        int64
	Level, Text string
}

func main() {
	var events []event
	if err := json.NewDecoder(os.Stdin).Decode(&events); err != nil {
		log.Fatal(err)
	}
	zone := time.FixedZone("", 3*3600)
	levels := map[string]slog.Level{"debug": slog.LevelDebug, "info": slog.LevelInfo, "warn": slog.LevelWarn, "error": slog.LevelError}
	options := &slog.HandlerOptions{Level: slog.LevelDebug}
	for name, handler := range map[string]func(*os.File) slog.Handler{
		"log-go-slog-json.txt": func(f *os.File) slog.Handler { return slog.NewJSONHandler(f, options) },
		"log-go-slog-text.txt": func(f *os.File) slog.Handler { return slog.NewTextHandler(f, options) },
	} {
		file, _ := os.Create(os.Args[1] + "/" + name)
		for index, e := range events {
			record := slog.NewRecord(time.UnixMilli(e.Time).In(zone), levels[e.Level], e.Text, 0)
			record.Add("index", index, "note", "a \"quoted\" = b")
			handler(file).Handle(context.Background(), record)
		}
		file.Close()
	}
}
'''

RUBY = r'''require 'json'; require 'logger'
format = Logger::Formatter.new
print JSON.parse(STDIN.read).map { |e| format.call(e['level'].upcase, Time.at(e['time'] / 1000, e['time'] % 1000, :millisecond).utc, nil, e['text']) }.join
'''


def main():
    found = events()
    source = json.dumps(found).encode()
    write('log-python-logging.txt', python_logging(found))
    with tempfile.TemporaryDirectory() as folder:
        with open(os.path.join(folder, 'main.go'), 'w', encoding='utf-8') as handle:
            handle.write(GO)
        subprocess.run(['go', 'run', os.path.join(folder, 'main.go'), HERE], input=source, check=True)
    ruby = subprocess.run(['ruby', '-e', RUBY], input=source, check=True, stdout=subprocess.PIPE)
    write('log-ruby-logger.txt', ruby.stdout.decode())

    status = {'debug': 200, 'info': 304, 'warn': 404, 'error': 502}
    zone = datetime.timezone(datetime.timedelta(hours=-7, minutes=-30))
    write('log-access.txt', ''.join(f'10.1.2.{index % 200} - {"-" if index % 5 else "mira"} [{when(event, zone).strftime("%d/%b/%Y:%H:%M:%S %z")}] "GET /{event["level"]}/{index}?q=%22x%22 HTTP/1.1" {status[event["level"]]} {index * 7} "https://example.com/" "Agent \\"{index}\\" (test)"\n' for index, event in enumerate(found)))
    write('log-nginx-error.txt', ''.join(f'{when(event).strftime("%Y/%m/%d %H:%M:%S")} [{event["level"]}] 41#41: *{index} {event["text"]}\n' for index, event in enumerate(found)))
    write('log-apache-error.txt', ''.join(f'[{when(event).strftime("%a %b %d %H:%M:%S.%f %Y")}] [core:{event["level"]}] [pid 41:tid 7] [client 10.0.0.1:{4000 + index}] {event["text"]}\n' for index, event in enumerate(found)))
    severity = {'debug': 7, 'info': 6, 'warn': 4, 'error': 3}
    write('log-syslog.txt', ''.join(f'<{8 + severity[event["level"]]}>{when(event).strftime("%b %e %H:%M:%S")} host app[41]: {event["text"]}\n' for event in found))
    write('log-syslog-5424.txt', ''.join(f'<{8 + severity[event["level"]]}>1 {when(event).isoformat(timespec="milliseconds")} host app 41 - [x@1 a="]\\"["] {event["text"]}\n' for event in found))
    write('logs.json', json.dumps(found, indent=0) + '\n')


if __name__ == '__main__':
    main()
