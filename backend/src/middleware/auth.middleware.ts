import { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import { JWT_PASSWORD } from "../config";

export const userMiddleware = (req: Request, res: Response, next: NextFunction) => {
  const token = req.cookies?.token;

  if (!token) {
    res.status(403).json({ message: "You are not logged in" });
    return;
  }

  try {
    const decoded = jwt.verify(token, JWT_PASSWORD) as { id?: unknown };
    if (typeof decoded?.id !== "string" || !mongoose.isValidObjectId(decoded.id)) {
      res.status(403).json({ message: "Invalid token payload" });
      return;
    }
    // @ts-ignore
    req.userId = decoded.id;
    next();
  } catch (e) {
    res.status(403).json({ message: "Invalid or expired token" });
  }
};