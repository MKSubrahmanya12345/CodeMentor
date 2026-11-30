from contextlib import asynccontextmanager
from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from .config import WORKSPACES_DIR
from .db import init_db
from .routes_fixes import router as fixes_router
from .routes_projects import router as projects_router


@asynccontextmanager
async def lifespan(_app: FastAPI):
    WORKSPACES_DIR.mkdir(parents=True, exist_ok=True)
    init_db()
    yield


app = FastAPI(title="RepoMind API", version="1.0.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(HTTPException)
async def http_exception_handler(_request: Request, exc: HTTPException):
    return JSONResponse(status_code=exc.status_code, content={"error": str(exc.detail)})


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(_request: Request, exc: RequestValidationError):
    msgs = "; ".join(err.get("msg", "Invalid input") for err in exc.errors())
    return JSONResponse(status_code=400, content={"error": msgs or "Validation error"})


@app.exception_handler(Exception)
async def unhandled_exception_handler(_request: Request, _exc: Exception):
    return JSONResponse(status_code=500, content={"error": "Internal server error"})


@app.get("/api/health")
async def health():
    return {"ok": True}


app.include_router(projects_router)
app.include_router(fixes_router)
