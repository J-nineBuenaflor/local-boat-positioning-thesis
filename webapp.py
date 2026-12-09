#!/usr/bin/python3
import threading
import time
import subprocess
from flask import Flask
from waitress import serve

app = Flask(__name__)

def get_ip():
    try:
        raw_output = subprocess.check_output(['/usr/bin/hostname', '-I']).decode().strip()
        return raw_output.split()[0] if raw_output else "127.0.0.1"
    except Exception:
        return "Error fetching IP"

@app.route('/')
def index():
    ip_addr = get_ip()
    return f"""
    <html>
        <head>
            <title>Pi Hotspot Gateway</title>
            <style>
                body {{ font-family: sans-serif; text-align: center; padding-top: 100px; background-color: #f4f6f9; }}
                .card {{ display: inline-block; border: 1px solid #ccc; padding: 40px; border-radius: 15px; background: white; box-shadow: 0 4px 6px rgba(0,0,0,0.1); }}
                h2 {{ color: #2a7ae2; font-size: 32px; margin: 10px 0; }}
            </style>
        </head>
        <body>
            <div class="card">
                <h1>Wireless Gateway Active</h1>
                <p>Microcontrollers must connect to this IP:</p>
                <h2>{ip_addr}:5005</h2>
                <p style="color: #666;"><small>Network Status: Local Offline (Port 5005)</small></p>
            </div>
        </body>
    </html>
    """

def launch_browser():
    time.sleep(1.5)
    
    # Sandboxed Chromium
    try:
        subprocess.run([
            'sudo', '-u', 'group7-thesis', 'chromium', 
            '--app=http://127.0.0.1', 
            '--no-first-run', 
            '--password-store=basic'
        ])
    except Exception as e:
        print(f"Browser launch failed: {e}")
    finally:
        import os
        print("Browser closed. Shutting down server...")
        os._exit(0)

if __name__ == '__main__':
    threading.Thread(target=launch_browser, daemon=True).start()
    
    # Waitress configured to listen on port 5005 for nginx reverse proxy
    serve(app, host='0.0.0.0', port=5005, threads=4)